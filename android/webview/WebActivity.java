package __PKG__;

import android.annotation.SuppressLint;
import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.net.Uri;
import android.os.Bundle;
import android.util.Base64;
import android.webkit.JavascriptInterface;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Toast;
import androidx.core.content.FileProvider;
import java.io.File;
import java.io.FileOutputStream;

/* Test app: shows the site inside the app's own WebView (light theme, so Android never darkens it),
   instead of handing it to the phone's browser, which painted it dark. */
public class WebActivity extends Activity {
    static final String HOME = "https://__HOST__/";
    static final int PICK = 41;
    WebView web;
    ValueCallback<Uri[]> pickCb;

    @SuppressLint("SetJavaScriptEnabled")
    @Override protected void onCreate(Bundle b) {
        super.onCreate(b);
        web = new WebView(this);
        setContentView(web);
        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setDatabaseEnabled(true);
        s.setSupportMultipleWindows(false); // window.open opens here, then goes out through shouldOverrideUrlLoading
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(true);
        s.setMediaPlaybackRequiresUserGesture(false);
        if (android.os.Build.VERSION.SDK_INT >= 33) s.setAlgorithmicDarkeningAllowed(false);
        web.addJavascriptInterface(new Bridge(), "TPAndroid");
        web.setWebViewClient(new WebViewClient() {
            @Override public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest r) {
                Uri u = r.getUrl(); String sc = u.getScheme() == null ? "" : u.getScheme();
                if ((sc.equals("https") || sc.equals("http")) && Uri.parse(HOME).getHost().equalsIgnoreCase(u.getHost())) return false;
                if (sc.equals("https") || sc.equals("http") || sc.equals("mailto") || sc.equals("tel") || sc.equals("whatsapp") || sc.equals("sms")) { open(u); return true; }
                return true; // other schemes (intent:, file:, javascript:) are ignored
            }
        });
        web.setWebChromeClient(new WebChromeClient() {
            @Override public boolean onShowFileChooser(WebView v, ValueCallback<Uri[]> cb, FileChooserParams p) {
                if (pickCb != null) pickCb.onReceiveValue(null);
                pickCb = cb;
                try { startActivityForResult(p.createIntent(), PICK); } catch (ActivityNotFoundException e) { pickCb = null; return false; }
                return true;
            }
        });
        if (android.os.Build.VERSION.SDK_INT >= 33) getOnBackInvokedDispatcher().registerOnBackInvokedCallback(android.window.OnBackInvokedDispatcher.PRIORITY_DEFAULT, () -> { if (web.canGoBack()) web.goBack(); else finish(); });
        Uri start = getIntent() != null ? getIntent().getData() : null;
        if (b != null) web.restoreState(b);
        else web.loadUrl(start != null && "https".equals(start.getScheme()) && Uri.parse(HOME).getHost().equalsIgnoreCase(start.getHost()) ? start.toString() : HOME);
    }
    void open(Uri u) {
        try { startActivity(new Intent(Intent.ACTION_VIEW, u)); } catch (ActivityNotFoundException e) { Toast.makeText(this, "No app can open this", Toast.LENGTH_SHORT).show(); }
    }
    @Override protected void onActivityResult(int req, int res, Intent data) {
        if (req == PICK && pickCb != null) { pickCb.onReceiveValue(WebChromeClient.FileChooserParams.parseResult(res, data)); pickCb = null; return; }
        super.onActivityResult(req, res, data);
    }
    @Override protected void onSaveInstanceState(Bundle o) { super.onSaveInstanceState(o); web.saveState(o); }
    @Override public void onBackPressed() { if (web.canGoBack()) web.goBack(); else super.onBackPressed(); }

    /* The page hands finished files (PDF, PNG, CSV) here, because a WebView can't download blob: links. */
    class Bridge {
        @JavascriptInterface public void shareFile(String b64, String mime, String name, boolean view) {
            try {
                File dir = new File(getCacheDir(), "tp"); dir.mkdirs();
                String safe = name == null ? "file" : name.replaceAll("[^A-Za-z0-9._ -]", "_");
                File f = new File(dir, safe.isEmpty() ? "file" : safe);
                try (FileOutputStream o = new FileOutputStream(f)) { o.write(Base64.decode(b64, Base64.DEFAULT)); }
                Uri uri = FileProvider.getUriForFile(WebActivity.this, getPackageName() + ".tpfiles", f);
                Intent i;
                if (view) { i = new Intent(Intent.ACTION_VIEW); i.setDataAndType(uri, mime); }
                else { i = new Intent(Intent.ACTION_SEND); i.setType(mime); i.putExtra(Intent.EXTRA_STREAM, uri); i = Intent.createChooser(i, safe); }
                i.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
                final Intent go = i;
                runOnUiThread(() -> { try { startActivity(go); } catch (ActivityNotFoundException e) { Toast.makeText(WebActivity.this, "No app can open this file", Toast.LENGTH_SHORT).show(); } });
            } catch (Exception e) {
                runOnUiThread(() -> Toast.makeText(WebActivity.this, "Could not save the file", Toast.LENGTH_SHORT).show());
            }
        }
    }
}
