import fs from 'node:fs';
import path from 'node:path';

const root = process.cwd();
const javaDir = path.join(root, 'android/app/src/main/java/app/yupikx/cinema');
fs.mkdirSync(javaDir, { recursive: true });
fs.writeFileSync(path.join(javaDir, 'MainActivity.java'), `package app.yupikx.cinema;

import android.os.Bundle;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(OfflineDownloadsPlugin.class);
        registerPlugin(YupikxPipPlugin.class);
        super.onCreate(savedInstanceState);
    }

    @Override
    public void onBackPressed() {
        if (getBridge() != null && getBridge().getWebView() != null
                && getBridge().getWebView().canGoBack()) {
            getBridge().getWebView().evaluateJavascript("history.back()", null);
            return;
        }
        super.onBackPressed();
    }
}
`);

fs.writeFileSync(path.join(javaDir, 'OfflineDownloadsPlugin.java'), `package app.yupikx.cinema;

import android.app.DownloadManager;
import android.content.Context;
import android.database.Cursor;
import android.net.Uri;
import android.os.Environment;
import android.util.Base64;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.util.Map;

@CapacitorPlugin(name = "OfflineDownloads")
public class OfflineDownloadsPlugin extends Plugin {
    private DownloadManager manager() {
        return (DownloadManager) getContext().getSystemService(Context.DOWNLOAD_SERVICE);
    }

    @PluginMethod
    public void enqueue(PluginCall call) {
        String url = call.getString("url");
        String title = call.getString("title", "Yupikx episode");
        String episodeId = call.getString("episodeId");
        Uri parsedUrl = url == null ? null : Uri.parse(url);
        if (url == null || episodeId == null || parsedUrl == null
                || !"https".equals(parsedUrl.getScheme())
                || !"yupikx-library.onrender.com".equals(parsedUrl.getHost())
                || parsedUrl.getPort() != -1
                || parsedUrl.getPath() == null
                || !parsedUrl.getPath().matches("/api/episodes/[0-9]+/stream")) {
            call.reject("Недопустимый адрес загрузки.");
            return;
        }
        try {
            DownloadManager.Request request = new DownloadManager.Request(Uri.parse(url));
            request.setTitle(title);
            request.setDescription("Загрузка серии для просмотра офлайн");
            request.setMimeType("video/mp4");
            request.setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED);
            request.setAllowedOverMetered(true);
            request.setAllowedOverRoaming(false);
            request.setDestinationInExternalFilesDir(getContext(), Environment.DIRECTORY_MOVIES, "Yupikx/episode-" + episodeId + ".mp4");
            long id = manager().enqueue(request);
            getContext().getSharedPreferences("yupikx_offline", Context.MODE_PRIVATE)
                .edit().putString("episode_" + episodeId, String.valueOf(id)).putString("title_" + episodeId, title).apply();
            JSObject result = new JSObject();
            result.put("downloadId", String.valueOf(id));
            result.put("episodeId", episodeId);
            call.resolve(result);
        } catch (Exception e) {
            call.reject("Не удалось начать загрузку: " + e.getMessage());
        }
    }

    @PluginMethod
    public void list(PluginCall call) {
        JSArray items = new JSArray();
        Map<String, ?> saved = getContext().getSharedPreferences("yupikx_offline", Context.MODE_PRIVATE).getAll();
        DownloadManager dm = manager();
        for (Map.Entry<String, ?> entry : saved.entrySet()) {
            if (!entry.getKey().startsWith("episode_")) continue;
            String episodeId = entry.getKey().substring(8);
            long id;
            try { id = Long.parseLong(String.valueOf(entry.getValue())); } catch (Exception ex) { continue; }
            DownloadManager.Query query = new DownloadManager.Query().setFilterById(id);
            try (Cursor cursor = dm.query(query)) {
                if (cursor == null || !cursor.moveToFirst()) continue;
                int status = cursor.getInt(cursor.getColumnIndexOrThrow(DownloadManager.COLUMN_STATUS));
                long soFar = cursor.getLong(cursor.getColumnIndexOrThrow(DownloadManager.COLUMN_BYTES_DOWNLOADED_SO_FAR));
                long total = cursor.getLong(cursor.getColumnIndexOrThrow(DownloadManager.COLUMN_TOTAL_SIZE_BYTES));
                String reason = cursor.getString(cursor.getColumnIndexOrThrow(DownloadManager.COLUMN_REASON));
                JSObject item = new JSObject();
                item.put("episodeId", episodeId);
                item.put("title", getContext().getSharedPreferences("yupikx_offline", Context.MODE_PRIVATE).getString("title_" + episodeId, "Серия #" + episodeId));
                item.put("downloadId", String.valueOf(id));
                item.put("status", status == DownloadManager.STATUS_SUCCESSFUL ? "completed" :
                    status == DownloadManager.STATUS_FAILED ? "failed" :
                    status == DownloadManager.STATUS_PAUSED ? "paused" :
                    status == DownloadManager.STATUS_PENDING ? "pending" : "downloading");
                item.put("downloadedBytes", soFar);
                item.put("totalBytes", total);
                item.put("reason", reason);
                String localUri = status == DownloadManager.STATUS_SUCCESSFUL
                    ? cursor.getString(cursor.getColumnIndexOrThrow(DownloadManager.COLUMN_LOCAL_URI)) : null;
                if (localUri != null) item.put("uri", localUri);
                items.put(item);
            }
        }
        JSObject result = new JSObject();
        result.put("downloads", items);
        call.resolve(result);
    }

    @PluginMethod
    public void delete(PluginCall call) {
        String episodeId = call.getString("episodeId");
        if (episodeId == null) { call.reject("Не указан номер серии."); return; }
        String key = "episode_" + episodeId;
        String raw = getContext().getSharedPreferences("yupikx_offline", Context.MODE_PRIVATE).getString(key, null);
        if (raw != null) {
            try { manager().remove(Long.parseLong(raw)); } catch (Exception ignored) {}
            getContext().getSharedPreferences("yupikx_offline", Context.MODE_PRIVATE).edit().remove(key).remove("title_" + episodeId).apply();
        }
        JSObject result = new JSObject();
        result.put("ok", true);
        call.resolve(result);
    }
}
`);

const res = path.join(root, 'android/app/src/main/res');
const valuesDir = path.join(res, 'values');
const adaptiveDir = path.join(res, 'mipmap-anydpi-v26');
const drawableDir = path.join(res, 'drawable-nodpi');
fs.mkdirSync(valuesDir, { recursive: true });
fs.mkdirSync(adaptiveDir, { recursive: true });
fs.mkdirSync(drawableDir, { recursive: true });

const sharp = (await import('sharp')).default;
const assetsDir = path.join(root, 'assets');
const logoPath = path.join(assetsDir, 'yupikx-logo.jpg');
const logoB64Path = path.join(assetsDir, 'yupikx-logo.jpg.b64');
if (!fs.existsSync(logoPath) && fs.existsSync(logoB64Path)) {
  fs.writeFileSync(logoPath, Buffer.from(fs.readFileSync(logoB64Path, 'utf8').trim(), 'base64'));
}
if (!fs.existsSync(logoPath)) throw new Error('Missing official Yupikx logo asset');
const logo = sharp(logoPath, { failOn: 'none' }).rotate();
const padded = (size, ratio = 0.88) => logo.clone().resize(Math.round(size * ratio), Math.round(size * ratio), { fit: 'contain', background: '#ffffff' }).extend({
  top: Math.round(size * (1-ratio)/2), bottom: Math.round(size * (1-ratio)/2),
  left: Math.round(size * (1-ratio)/2), right: Math.round(size * (1-ratio)/2), background: '#ffffff'
});
await padded(512, 0.70).png().toFile(path.join(drawableDir, 'ic_yupikx_foreground.png'));
for (const [density, size] of [['mdpi',48],['hdpi',72],['xhdpi',96],['xxhdpi',144],['xxxhdpi',192]]) {
  const dir = path.join(res, 'mipmap-' + density);
  fs.mkdirSync(dir, { recursive: true });
  await padded(size, 0.88).png().toFile(path.join(dir, 'ic_launcher.png'));
  await padded(size, 0.88).png().toFile(path.join(dir, 'ic_launcher_round.png'));
}
const adaptive = '<?xml version="1.0" encoding="utf-8"?>\n<adaptive-icon xmlns:android="http://schemas.android.com/apk/res/android">\n    <background android:drawable="@color/yupikx_launcher_background"/>\n    <foreground android:drawable="@drawable/ic_yupikx_foreground"/>\n</adaptive-icon>\n';
fs.writeFileSync(path.join(adaptiveDir, 'ic_launcher.xml'), adaptive);
fs.writeFileSync(path.join(adaptiveDir, 'ic_launcher_round.xml'), adaptive);
fs.writeFileSync(path.join(valuesDir, 'yupikx_colors.xml'), '<?xml version="1.0" encoding="utf-8"?>\n<resources><color name="yupikx_launcher_background">#FFFFFF</color></resources>\n');

const svg = await padded(1024, 0.88).png().toBuffer();
const iosIconDir = path.join(root, 'ios/App/App/Assets.xcassets/AppIcon.appiconset');
fs.mkdirSync(iosIconDir, { recursive: true });
await sharp(svg).png().toFile(path.join(iosIconDir, 'AppIcon-1024.png'));
fs.writeFileSync(path.join(iosIconDir, 'Contents.json'), JSON.stringify({
  images: [{ filename: 'AppIcon-1024.png', idiom: 'universal', platform: 'ios', size: '1024x1024' }],
  info: { author: 'xcode', version: 1 }
}, null, 2));


fs.writeFileSync(path.join(javaDir, 'YupikxPipPlugin.java'), `package app.yupikx.cinema;

import android.app.PictureInPictureParams;
import android.os.Build;
import android.util.Rational;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.JSObject;

@CapacitorPlugin(name = "YupikxPip")
public class YupikxPipPlugin extends Plugin {
    @PluginMethod
    public void enter(PluginCall call) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) {
            call.reject("Picture-in-Picture требует Android 8.0 или новее.");
            return;
        }
        try {
            int width = Math.max(1, call.getInt("width", 16));
            int height = Math.max(1, call.getInt("height", 9));
            PictureInPictureParams params = new PictureInPictureParams.Builder()
                .setAspectRatio(new Rational(width, height))
                .build();
            boolean entered = getActivity().enterPictureInPictureMode(params);
            if (!entered) {
                call.reject("Android не разрешил режим плавающего окна.");
                return;
            }
            JSObject result = new JSObject();
            result.put("entered", true);
            call.resolve(result);
        } catch (Exception error) {
            call.reject("Не удалось включить Picture-in-Picture.", error);
        }
    }
}
`);

const manifestPath = path.join(root, 'android/app/src/main/AndroidManifest.xml');
if (fs.existsSync(manifestPath)) {
  let manifest = fs.readFileSync(manifestPath, 'utf8');
  if (!manifest.includes('android:supportsPictureInPicture="true"')) {
    manifest = manifest.replace(/<activity\b/, '<activity android:supportsPictureInPicture="true" android:resizeableActivity="true"');
    fs.writeFileSync(manifestPath, manifest);
  }
}
