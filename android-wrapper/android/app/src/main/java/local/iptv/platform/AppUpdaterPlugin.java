package local.iptv.platform;

import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.ClipData;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.provider.Settings;

import androidx.core.content.FileProvider;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicBoolean;

@CapacitorPlugin(name = "AppUpdater")
public class AppUpdaterPlugin extends Plugin {

    private final Handler mainHandler = new Handler(Looper.getMainLooper());
    private final ExecutorService executor = Executors.newSingleThreadExecutor();
    private final AtomicBoolean downloading = new AtomicBoolean(false);
    private final AtomicBoolean cancelRequested = new AtomicBoolean(false);

    private static final class UpdateException extends Exception {
        final String code;

        UpdateException(String message, String code) {
            super(message);
            this.code = code;
        }
    }

    @Override
    protected void handleOnResume() {
        // Avisa al frontend al volver de Ajustes o del instalador del sistema.
        if (!downloading.get()) notifyListeners("resumed", new JSObject());
    }

    @PluginMethod
    public void getInfo(PluginCall call) {
        try {
            Context context = getContext();
            PackageManager pm = context.getPackageManager();
            PackageInfo info = pm.getPackageInfo(context.getPackageName(), 0);
            long versionCode = Build.VERSION.SDK_INT >= Build.VERSION_CODES.P
                    ? info.getLongVersionCode()
                    : info.versionCode;
            JSObject result = new JSObject();
            result.put("version", info.versionName == null ? "0" : info.versionName);
            result.put("versionCode", versionCode);
            result.put("packageName", context.getPackageName());
            result.put("canInstall", canInstall(context));
            result.put("downloading", downloading.get());
            call.resolve(result);
        } catch (Exception error) {
            call.reject("No se pudo obtener la versión instalada.", "INFO_ERROR");
        }
    }

    @PluginMethod
    public void openInstallSettings(PluginCall call) {
        Context context = getContext();
        Intent intent;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            intent = new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                    Uri.parse("package:" + context.getPackageName()));
        } else {
            intent = new Intent(Settings.ACTION_SECURITY_SETTINGS);
        }
        intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        try {
            Activity activity = getActivity();
            if (activity != null) activity.startActivity(intent);
            else context.startActivity(intent);
            call.resolve();
        } catch (ActivityNotFoundException error) {
            // Algunos Android TV no exponen esa pantalla concreta.
            try {
                Intent fallback = new Intent(Settings.ACTION_SECURITY_SETTINGS);
                fallback.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                Activity activity = getActivity();
                if (activity != null) activity.startActivity(fallback);
                else context.startActivity(fallback);
                call.resolve();
            } catch (Exception ignored) {
                call.reject("Abre los ajustes del sistema y permite instalar apps desconocidas para IPTV Local.", "NO_SETTINGS");
            }
        }
    }

    @PluginMethod
    public void downloadAndInstall(PluginCall call) {
        final String urlValue = call.getString("url");
        if (urlValue == null || !(urlValue.startsWith("http://") || urlValue.startsWith("https://"))) {
            call.reject("La dirección de descarga no es válida.", "BAD_URL");
            return;
        }
        final Context context = getContext().getApplicationContext();
        if (!canInstall(context)) {
            call.reject("Permite instalar apps desconocidas para IPTV Local y vuelve a intentarlo.", "PERMISSION");
            return;
        }
        if (!downloading.compareAndSet(false, true)) {
            call.reject("Ya hay una descarga en curso.", "BUSY");
            return;
        }
        cancelRequested.set(false);

        final File dir = new File(context.getCacheDir(), "updater");
        final File target = new File(dir, "iptv-local-update.apk");

        executor.execute(() -> {
            FileOutputStream output = null;
            HttpURLConnection connection = null;
            try {
                if (!dir.isDirectory() && !dir.mkdirs()) {
                    throw new UpdateException("No se pudo preparar la carpeta de descarga.", "STORAGE");
                }
                if (target.exists() && !target.delete()) {
                    throw new UpdateException("No se pudo reemplazar la descarga anterior.", "STORAGE");
                }

                URL url = new URL(urlValue);
                connection = (HttpURLConnection) url.openConnection();
                connection.setConnectTimeout(15000);
                connection.setReadTimeout(30000);
                connection.setInstanceFollowRedirects(true);
                connection.setRequestProperty("Accept", "application/vnd.android.package-archive");
                int status = connection.getResponseCode();
                if (status != HttpURLConnection.HTTP_OK) {
                    throw new UpdateException("El servidor respondió HTTP " + status + " al descargar el APK.", "HTTP");
                }
                long total = connection.getContentLengthLong();
                if (total > 0 && total < 100_000L) {
                    throw new UpdateException("El archivo descargado no parece un APK válido.", "BAD_APK");
                }

                output = new FileOutputStream(target);
                InputStream input = connection.getInputStream();
                byte[] buffer = new byte[64 * 1024];
                long received = 0L;
                int lastPercent = -1;
                long lastNotify = 0L;
                int read;
                while ((read = input.read(buffer)) != -1) {
                    if (cancelRequested.get()) {
                        throw new UpdateException("Descarga cancelada.", "CANCELLED");
                    }
                    output.write(buffer, 0, read);
                    received += read;
                    int percent = total > 0 ? (int) Math.min(100, received * 100 / total) : -1;
                    long now = System.currentTimeMillis();
                    if (percent != lastPercent && (percent < 0 || percent == 100 || now - lastNotify >= 150)) {
                        lastPercent = percent;
                        lastNotify = now;
                        final int shown = percent;
                        final long got = received;
                        mainHandler.post(() -> {
                            JSObject payload = new JSObject();
                            payload.put("percent", shown);
                            payload.put("received", got);
                            payload.put("total", total);
                            notifyListeners("downloadProgress", payload);
                        });
                    }
                }
                output.flush();
                output.close();
                output = null;

                if (cancelRequested.get()) {
                    throw new UpdateException("Descarga cancelada.", "CANCELLED");
                }
                if (total > 0 && received != total) {
                    throw new UpdateException("La descarga quedó incompleta. Inténtalo de nuevo.", "INCOMPLETE");
                }

                verifyApk(context, target);
                mainHandler.post(() -> {
                    downloading.set(false);
                    try {
                        launchInstaller(context, target);
                        JSObject result = new JSObject();
                        result.put("started", true);
                        call.resolve(result);
                    } catch (UpdateException error) {
                        call.reject(error.getMessage(), error.code);
                    }
                });
            } catch (UpdateException error) {
                if (connection != null) connection.disconnect();
                if (output != null) {
                    try { output.close(); } catch (IOException ignored) { /* nada */ }
                }
                if (!"CANCELLED".equals(error.code) && target.exists()) target.delete();
                mainHandler.post(() -> {
                    downloading.set(false);
                    call.reject(error.getMessage(), error.code);
                });
            } catch (Exception error) {
                if (connection != null) connection.disconnect();
                if (output != null) {
                    try { output.close(); } catch (IOException ignored) { /* nada */ }
                }
                if (target.exists()) target.delete();
                mainHandler.post(() -> {
                    downloading.set(false);
                    call.reject("No se pudo descargar la actualización.", "DOWNLOAD");
                });
            }
        });
    }

    @PluginMethod
    public void cancelDownload(PluginCall call) {
        cancelRequested.set(true);
        call.resolve();
    }

    private boolean canInstall(Context context) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            return context.getPackageManager().canRequestPackageInstalls();
        }
        return true;
    }

    private void verifyApk(Context context, File file) throws UpdateException {
        PackageManager pm = context.getPackageManager();
        PackageInfo archive = pm.getPackageArchiveInfo(file.getAbsolutePath(), 0);
        if (archive == null) {
            file.delete();
            throw new UpdateException("El archivo descargado no es un APK válido.", "BAD_APK");
        }
        if (!context.getPackageName().equals(archive.packageName)) {
            file.delete();
            throw new UpdateException("El APK descargado no corresponde a IPTV Local.", "BAD_APK");
        }
        long newCode = Build.VERSION.SDK_INT >= Build.VERSION_CODES.P
                ? archive.getLongVersionCode()
                : archive.versionCode;
        try {
            PackageInfo installed = pm.getPackageInfo(context.getPackageName(), 0);
            long currentCode = Build.VERSION.SDK_INT >= Build.VERSION_CODES.P
                    ? installed.getLongVersionCode()
                    : installed.versionCode;
            if (newCode <= currentCode) {
                file.delete();
                throw new UpdateException("La versión publicada no es más reciente que la instalada.", "SAME_VERSION");
            }
        } catch (PackageManager.NameNotFoundException error) {
            throw new UpdateException("No se pudo comprobar la versión instalada.", "INFO_ERROR");
        }
    }

    private void launchInstaller(Context context, File file) throws UpdateException {
        Uri uri = FileProvider.getUriForFile(context, context.getPackageName() + ".fileprovider", file);
        Intent intent = new Intent(Intent.ACTION_VIEW);
        intent.setDataAndType(uri, "application/vnd.android.package-archive");
        intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);
        intent.setClipData(ClipData.newRawUri("apk", uri));
        try {
            context.startActivity(intent);
        } catch (ActivityNotFoundException error) {
            throw new UpdateException("No se encontró el instalador de paquetes del sistema.", "NO_INSTALLER");
        } catch (SecurityException error) {
            throw new UpdateException("Android bloqueó la instalación. Revisa el permiso de apps desconocidas.", "PERMISSION");
        }
    }
}
