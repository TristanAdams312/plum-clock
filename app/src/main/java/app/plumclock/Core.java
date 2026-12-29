package app.plumclock;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.Inet4Address;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.net.NetworkInterface;
import java.net.ServerSocket;
import java.net.Socket;
import java.net.URL;
import java.net.URLDecoder;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.SecureRandom;
import java.util.Collections;
import java.util.HashMap;
import java.util.Map;
import java.util.Properties;
import java.util.TreeMap;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * The small web server inside the app. The TV screen and the phone page both talk to it.
 * Everything is stored in one file on the TV. Requests need the secret key from the QR code.
 */
public class Core {
    public interface Assets { InputStream open(String name) throws IOException; }

    private static final int MAX_BODY = 64 * 1024, MAX_KEYS = 500, MAX_FETCH = 12 * 1024 * 1024;
    /** The only sites the app will fetch from. */
    private static final String[] HOSTS = {
        "api-web.nhle.com", "api.open-meteo.com", "geocoding-api.open-meteo.com",
        "api-endpoint.mta.info", "bustime-classic.mta.info", "bustime.mta.info",
        ".icloud.com", "calendar.google.com", "outlook.live.com", "outlook.office365.com" };

    private final File file;
    private final Assets assets;
    private final TreeMap<String, String> data = new TreeMap<>();
    private final ExecutorService pool = Executors.newFixedThreadPool(12);
    private String token;
    private long rev = System.currentTimeMillis();
    private ServerSocket server;

    public Core(File dir, Assets assets) throws IOException {
        this.file = new File(dir, "plum.properties");
        this.assets = assets;
        Properties p = new Properties();
        if (file.exists()) try (InputStream in = new FileInputStream(file)) { p.load(in); }
        for (String k : p.stringPropertyNames()) if (!k.equals("#token")) data.put(k, p.getProperty(k));
        token = p.getProperty("#token");
        if (token == null) {
            byte[] b = new byte[12];
            new SecureRandom().nextBytes(b);
            StringBuilder s = new StringBuilder();
            for (byte x : b) s.append(String.format("%02x", x));
            token = s.toString();
            save();
        }
    }

    public void start() throws IOException {
        IOException last = null;
        for (int port = 8787; port < 8797 && server == null; port++) {
            try {
                ServerSocket s = new ServerSocket();
                s.setReuseAddress(true); // keep the same address after a restart, so the phone shortcut still works
                s.bind(new InetSocketAddress(port));
                server = s;
            } catch (IOException e) { last = e; }
        }
        if (server == null) throw last;
        Thread t = new Thread(() -> {
            while (!server.isClosed()) {
                try {
                    Socket s = server.accept();
                    pool.execute(() -> handle(s));
                } catch (IOException e) { /* closed, or a dropped connection */ }
            }
        }, "plum-server");
        t.setDaemon(true);
        t.start();
    }

    public void stop() {
        try { server.close(); } catch (IOException e) { /* already closed */ }
        pool.shutdownNow();
    }

    public String tvUrl() { return "http://127.0.0.1:" + server.getLocalPort() + "/tv.html?k=" + token; }

    /** The address for the phone, or an empty string with no network. */
    private String phoneUrl() {
        String best = "";
        try {
            for (NetworkInterface n : Collections.list(NetworkInterface.getNetworkInterfaces())) {
                if (!n.isUp() || n.isLoopback() || n.isVirtual()) continue;
                for (InetAddress a : Collections.list(n.getInetAddresses())) {
                    if (!(a instanceof Inet4Address) || !a.isSiteLocalAddress()) continue;
                    String u = "http://" + a.getHostAddress() + ":" + server.getLocalPort() + "/?k=" + token;
                    // Wi-Fi Direct (p2p) is not the home network
                    if (n.getName().startsWith("wlan") || n.getName().startsWith("eth")) return u;
                    if (!n.getName().startsWith("p2p")) best = u;
                }
            }
        } catch (IOException e) { /* no network */ }
        return best;
    }

    private synchronized void save() throws IOException {
        Properties p = new Properties();
        p.putAll(data);
        p.setProperty("#token", token);
        File tmp = new File(file.getPath() + ".tmp");
        try (FileOutputStream out = new FileOutputStream(tmp)) { p.store(out, null); out.getFD().sync(); }
        if (!tmp.renameTo(file)) throw new IOException("Could not save");
    }

    private synchronized void put(String key, String value) throws IOException {
        if (value.isEmpty()) data.remove(key);
        else if (data.containsKey(key) || data.size() < MAX_KEYS) data.put(key, value);
        else throw new IOException("Too many items");
        rev++;
        save();
    }

    private synchronized String state(String since) {
        if (String.valueOf(rev).equals(since)) return "{\"rev\":" + rev + "}";
        StringBuilder s = new StringBuilder("{\"rev\":" + rev + ",\"data\":{");
        String comma = "";
        for (Map.Entry<String, String> e : data.entrySet()) {
            s.append(comma).append(quote(e.getKey())).append(':').append(quote(e.getValue()));
            comma = ",";
        }
        return s.append("}}").toString();
    }

    private static String quote(String v) {
        StringBuilder s = new StringBuilder("\"");
        for (char c : v.toCharArray()) {
            if (c == '"' || c == '\\') s.append('\\').append(c);
            else if (c < 32 || c == 0x2028 || c == 0x2029) s.append(String.format("\\u%04x", (int) c));
            else s.append(c);
        }
        return s.append('"').toString();
    }

    private void handle(Socket socket) {
        try (Socket s = socket) {
            s.setSoTimeout(10000);
            InputStream in = s.getInputStream();
            String[] first = line(in).split(" ");
            int length = 0;
            for (String h = line(in); !h.isEmpty(); h = line(in))
                if (h.toLowerCase().startsWith("content-length:")) length = Integer.parseInt(h.substring(15).trim());
            OutputStream out = s.getOutputStream();
            if (first.length < 2) return;
            if (length < 0 || length > MAX_BODY) { reply(out, 413, "text/plain", "Too large".getBytes()); return; }
            byte[] body = new byte[length];
            for (int n = 0; n < length; ) {
                int r = in.read(body, n, length - n);
                if (r < 0) return;
                n += r;
            }
            route(out, first[0], first[1], new String(body, StandardCharsets.UTF_8));
        } catch (Exception e) { /* a phone that went away, or a bad request */ }
    }

    private void route(OutputStream out, String method, String target, String body) throws IOException {
        int q = target.indexOf('?');
        String path = q < 0 ? target : target.substring(0, q);
        Map<String, String> query = new HashMap<>();
        if (q >= 0) for (String part : target.substring(q + 1).split("&")) {
            int eq = part.indexOf('=');
            if (eq > 0) query.put(part.substring(0, eq), URLDecoder.decode(part.substring(eq + 1), "UTF-8"));
        }
        if (!path.startsWith("/api/")) { file(out, path.equals("/") ? "control.html" : path.substring(1)); return; }
        String k = query.get("k");
        if (k == null || !MessageDigest.isEqual(k.getBytes(StandardCharsets.UTF_8), token.getBytes(StandardCharsets.UTF_8))) {
            reply(out, 403, "text/plain", "Scan the code on the TV again".getBytes());
            return;
        }
        try {
            if (path.equals("/api/state")) reply(out, 200, "application/json", state(query.get("rev")).getBytes(StandardCharsets.UTF_8));
            else if (path.equals("/api/info")) reply(out, 200, "application/json", ("{\"url\":" + quote(phoneUrl()) + "}").getBytes(StandardCharsets.UTF_8));
            else if (path.equals("/api/put") && method.equals("POST")) {
                String key = query.get("key");
                if (key == null || !key.matches("[a-z]{1,20}(/[A-Za-z0-9-]{1,40})?")) { reply(out, 400, "text/plain", "Bad key".getBytes()); return; }
                put(key, body);
                reply(out, 200, "application/json", "{}".getBytes());
            }
            else if (path.equals("/api/get")) reply(out, 200, "application/octet-stream", fetch(query.get("u")));
            else reply(out, 404, "text/plain", "Not found".getBytes());
        } catch (Exception e) {
            reply(out, 502, "text/plain", String.valueOf(e.getMessage()).getBytes(StandardCharsets.UTF_8));
        }
    }

    private void file(OutputStream out, String name) throws IOException {
        if (!name.matches("[A-Za-z0-9-]+\\.(html|js|woff2)")) { reply(out, 404, "text/plain", "Not found".getBytes()); return; }
        try (InputStream in = assets.open(name)) {
            String type = name.endsWith("html") ? "text/html; charset=utf-8" : name.endsWith("js") ? "text/javascript; charset=utf-8" : "font/woff2";
            reply(out, 200, type, all(in, MAX_FETCH));
        } catch (IOException e) { reply(out, 404, "text/plain", "Not found".getBytes()); }
    }

    static boolean allowed(URL u) {
        String h = u.getHost().toLowerCase();
        if (!u.getProtocol().equals("https") || (u.getPort() != -1 && u.getPort() != 443) || u.getUserInfo() != null) return false;
        for (String a : HOSTS) if (a.startsWith(".") ? h.endsWith(a) : h.equals(a)) return true;
        return false;
    }

    /** Gets a page from one of the allowed sites, checking the address again after each redirect. */
    private static byte[] fetch(String address) throws IOException {
        URL u = new URL(address);
        for (int hop = 0; hop < 5; hop++) {
            if (!allowed(u)) throw new IOException("That site is not supported");
            HttpURLConnection c = (HttpURLConnection) u.openConnection();
            c.setInstanceFollowRedirects(false);
            c.setConnectTimeout(8000);
            c.setReadTimeout(12000);
            c.setRequestProperty("User-Agent", "PlumClock/2");
            try {
                int code = c.getResponseCode();
                if (code >= 300 && code < 400 && c.getHeaderField("Location") != null) { u = new URL(u, c.getHeaderField("Location")); continue; }
                if (code != 200) throw new IOException("The site answered " + code);
                try (InputStream in = c.getInputStream()) { return all(in, MAX_FETCH); }
            } finally { c.disconnect(); }
        }
        throw new IOException("Too many redirects");
    }

    private static byte[] all(InputStream in, int max) throws IOException {
        ByteArrayOutputStream b = new ByteArrayOutputStream();
        byte[] buf = new byte[16384];
        for (int n; (n = in.read(buf)) > 0; ) {
            b.write(buf, 0, n);
            if (b.size() > max) throw new IOException("Too large");
        }
        return b.toByteArray();
    }

    private static String line(InputStream in) throws IOException {
        StringBuilder s = new StringBuilder();
        for (int c; (c = in.read()) >= 0 && c != '\n'; ) {
            if (c != '\r') s.append((char) c);
            if (s.length() > 16384) throw new IOException("Too large");
        }
        return s.toString();
    }

    private static void reply(OutputStream out, int code, String type, byte[] body) throws IOException {
        String head = "HTTP/1.1 " + code + (code == 200 ? " OK" : " Error") + "\r\nContent-Type: " + type + "\r\nContent-Length: " + body.length
            + "\r\nCache-Control: no-store\r\nReferrer-Policy: no-referrer\r\nX-Content-Type-Options: nosniff\r\nConnection: close\r\n\r\n";
        out.write(head.getBytes(StandardCharsets.US_ASCII));
        out.write(body);
        out.flush();
    }
}
