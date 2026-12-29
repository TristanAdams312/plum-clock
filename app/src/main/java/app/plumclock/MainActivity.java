package app.plumclock;

import android.app.Activity;
import android.media.AudioManager;
import android.os.Bundle;
import android.view.WindowManager;
import android.webkit.JavascriptInterface;
import android.webkit.WebSettings;
import android.webkit.WebView;

/** Starts the server in Core and shows its TV page full screen. */
public class MainActivity extends Activity {
    private WebView web;
    private volatile Core core;

    @Override
    protected void onCreate(Bundle state) {
        super.onCreate(state);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        web = new WebView(this);
        web.setBackgroundColor(0xFF000000);
        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setMediaPlaybackRequiresUserGesture(false); // alarms may sound with no key press
        s.setTextZoom(100);
        web.addJavascriptInterface(new Shell(), "Shell");
        setContentView(web);
        web.requestFocus();
        new Thread(() -> {
            try {
                Core c = new Core(getFilesDir(), name -> getAssets().open(name));
                c.start();
                core = c;
                runOnUiThread(() -> { if (!isDestroyed()) web.loadUrl(c.tvUrl()); });
            } catch (Exception e) {
                runOnUiThread(() -> { if (!isDestroyed()) web.loadData("Plum Clock could not start. Restart the TV and try again.", "text/html", "utf-8"); });
            }
        }).start();
    }

    /** What the TV page may ask the TV to do. */
    private class Shell {
        @JavascriptInterface
        public void keepOn(boolean on) {
            runOnUiThread(() -> {
                if (on) getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
                else getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
            });
        }

        @JavascriptInterface
        public void volume(int percent) {
            try {
                AudioManager a = (AudioManager) getSystemService(AUDIO_SERVICE);
                int max = a.getStreamMaxVolume(AudioManager.STREAM_MUSIC);
                a.setStreamVolume(AudioManager.STREAM_MUSIC, Math.max(1, Math.min(100, percent) * max / 100), 0);
            } catch (RuntimeException e) { /* this TV keeps volume to itself */ }
        }
    }

    /** Back stops an alarm or closes a panel first, then leaves the app. */
    @Override
    public void onBackPressed() {
        web.evaluateJavascript("window.appBack ? window.appBack() : false", handled -> {
            if (!"true".equals(handled)) moveTaskToBack(true);
        });
    }

    @Override
    protected void onDestroy() {
        if (core != null) core.stop();
        web.destroy();
        super.onDestroy();
    }
}
