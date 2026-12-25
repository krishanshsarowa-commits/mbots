const fs = require('fs');
const path = require('path');
const {
  withAndroidManifest,
  withAppBuildGradle,
  withDangerousMod,
  withGradleProperties,
  withMainActivity,
  withMainApplication,
} = require('expo/config-plugins');

const ALERT_SERVICE_KT = `package com.mbots.mobile

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.IBinder
import androidx.core.app.NotificationCompat
import androidx.core.app.ServiceCompat

/**
 * Lightweight zero-cloud Android Foreground Service (D-M5, #6).
 * Strictly opt-in (OFF by default in Settings -> Alerts). Displays a persistent
 * Live Update status notification so Android keeps the direct E2EE WebSocket alive
 * without any cloud push accounts or third-party servers.
 */
class MbotsAlertService : Service() {

  companion object {
    const val CHANNEL_ID = "mbots_live_status"
    const val NOTIFICATION_ID = 48164
    const val EXTRA_TITLE = "title"
    const val EXTRA_BODY = "body"
  }

  override fun onBind(intent: Intent?): IBinder? = null

  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
    val title = intent?.getStringExtra(EXTRA_TITLE) ?: "M Bots · Live Link"
    val body = intent?.getStringExtra(EXTRA_BODY) ?: "Zero-cloud E2EE alerts active"
    ensureChannel()
    val notification = buildNotification(title, body)
    try {
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
        ServiceCompat.startForeground(
          this,
          NOTIFICATION_ID,
          notification,
          ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC,
        )
      } else {
        startForeground(NOTIFICATION_ID, notification)
      }
    } catch (_: Throwable) {
      stopSelf()
    }
    return START_STICKY
  }

  override fun onDestroy() {
    ServiceCompat.stopForeground(this, ServiceCompat.STOP_FOREGROUND_REMOVE)
    super.onDestroy()
  }

  private fun ensureChannel() {
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
      val mgr = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
      val channel = NotificationChannel(
        CHANNEL_ID,
        "M Bots Live Connection",
        NotificationManager.IMPORTANCE_LOW,
      ).apply {
        description = "Shows direct E2EE link status when opt-in background alerts are active."
        setShowBadge(false)
      }
      mgr.createNotificationChannel(channel)
    }
  }

  private fun buildNotification(title: String, body: String): Notification {
    val launchIntent = packageManager.getLaunchIntentForPackage(packageName)?.apply {
      addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP)
    }
    val piFlags = PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
    val pendingIntent = if (launchIntent != null) {
      PendingIntent.getActivity(this, 0, launchIntent, piFlags)
    } else {
      null
    }
    return NotificationCompat.Builder(this, CHANNEL_ID)
      .setContentTitle(title)
      .setContentText(body)
      .setSmallIcon(R.mipmap.ic_launcher)
      .setOngoing(true)
      .setOnlyAlertOnce(true)
      .setSilent(true)
      .setColor(0xFFD71921.toInt())
      .setPriority(NotificationCompat.PRIORITY_LOW)
      .setContentIntent(pendingIntent)
      .build()
  }
}
`;

const ALERTS_MODULE_KT = `package com.mbots.mobile

import android.content.Intent
import android.os.Build
import com.facebook.react.ReactPackage
import com.facebook.react.bridge.NativeModule
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import com.facebook.react.uimanager.ViewManager

class MbotsForegroundAlertsModule(private val reactCtx: ReactApplicationContext) :
  ReactContextBaseJavaModule(reactCtx) {

  override fun getName(): String = "MbotsForegroundAlerts"

  @ReactMethod
  fun startService(title: String, body: String, promise: Promise) {
    try {
      val intent = Intent(reactCtx, MbotsAlertService::class.java).apply {
        putExtra(MbotsAlertService.EXTRA_TITLE, title)
        putExtra(MbotsAlertService.EXTRA_BODY, body)
      }
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
        reactCtx.startForegroundService(intent)
      } else {
        reactCtx.startService(intent)
      }
      promise.resolve(true)
    } catch (e: Throwable) {
      promise.reject("START_FAILED", e.message ?: "Failed to start background alert service", e)
    }
  }

  @ReactMethod
  fun updateService(title: String, body: String, promise: Promise) {
    startService(title, body, promise)
  }

  @ReactMethod
  fun stopService(promise: Promise) {
    try {
      val intent = Intent(reactCtx, MbotsAlertService::class.java)
      reactCtx.stopService(intent)
      promise.resolve(true)
    } catch (e: Throwable) {
      promise.reject("STOP_FAILED", e.message ?: "Failed to stop background alert service", e)
    }
  }
}

class MbotsForegroundAlertsPackage : ReactPackage {
  override fun createNativeModules(reactContext: ReactApplicationContext): List<NativeModule> =
    listOf(MbotsForegroundAlertsModule(reactContext))

  override fun createViewManagers(reactContext: ReactApplicationContext): List<ViewManager<*, *>> =
    emptyList()
}
`;

const SHARE_INTENT_MODULE_KT = `package com.mbots.mobile

import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.provider.OpenableColumns
import android.util.Base64
import com.facebook.react.ReactPackage
import com.facebook.react.bridge.NativeModule
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import com.facebook.react.modules.core.DeviceEventManagerModule
import com.facebook.react.uimanager.ViewManager
import org.json.JSONArray
import org.json.JSONObject
import java.io.ByteArrayOutputStream

object MbotsShareIntentHolder {
  private const val MAX_ATTACHMENTS = 3
  private const val MAX_ATTACHMENT_BYTES = 1536 * 1024
  private const val MAX_TEXT_CHARS = 16_384

  private val lock = Any()
  @Volatile
  private var pendingPayloadJson: String? = null
  @Volatile
  private var activeReactContext: ReactApplicationContext? = null

  fun attachReactContext(ctx: ReactApplicationContext?) {
    synchronized(lock) { activeReactContext = ctx }
  }

  fun consumePendingJson(): String? = synchronized(lock) { pendingPayloadJson }

  fun clearPending() {
    synchronized(lock) { pendingPayloadJson = null }
  }

  fun handleIncomingIntent(context: Context, intent: Intent?) {
    if (intent == null) return
    val action = intent.action ?: return
    if (action != Intent.ACTION_SEND && action != Intent.ACTION_SEND_MULTIPLE) return

    val subject = (intent.getStringExtra(Intent.EXTRA_SUBJECT) ?: "").trim().take(240)
    val text = (intent.getStringExtra(Intent.EXTRA_TEXT) ?: "").trim().take(MAX_TEXT_CHARS)
    val uris = ArrayList<Uri>()
    if (action == Intent.ACTION_SEND) {
      val singleUri: Uri? = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
        intent.getParcelableExtra(Intent.EXTRA_STREAM, Uri::class.java)
      } else {
        @Suppress("DEPRECATION")
        intent.getParcelableExtra(Intent.EXTRA_STREAM)
      }
      if (singleUri != null) uris.add(singleUri)
    } else if (action == Intent.ACTION_SEND_MULTIPLE) {
      val multiUris: ArrayList<Uri>? = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
        intent.getParcelableArrayListExtra(Intent.EXTRA_STREAM, Uri::class.java)
      } else {
        @Suppress("DEPRECATION")
        intent.getParcelableArrayListExtra(Intent.EXTRA_STREAM)
      }
      if (multiUris != null) uris.addAll(multiUris.take(MAX_ATTACHMENTS))
    }

    val attachmentsJson = JSONArray()
    for (uri in uris.take(MAX_ATTACHMENTS)) {
      val item = readUriAttachment(context, uri)
      if (item != null) attachmentsJson.put(item)
    }
    if (subject.isEmpty() && text.isEmpty() && attachmentsJson.length() == 0) return

    val payload = JSONObject().apply {
      put("subject", subject)
      put("text", text)
      put("attachments", attachmentsJson)
      put("receivedAt", System.currentTimeMillis())
    }.toString()

    val ctxToEmit: ReactApplicationContext?
    synchronized(lock) {
      pendingPayloadJson = payload
      ctxToEmit = activeReactContext
    }
    if (ctxToEmit != null && ctxToEmit.hasActiveReactInstance()) {
      try {
        ctxToEmit
          .getJSModule(DeviceEventManagerModule.RCTDeviceEventEmitter::class.java)
          .emit("mbots:shareIntent", payload)
      } catch (_: Throwable) {}
    }
  }

  private fun readUriAttachment(context: Context, uri: Uri): JSONObject? {
    return try {
      val resolver = context.contentResolver
      val mimeType = resolver.getType(uri) ?: "application/octet-stream"
      var displayName = "shared-file"
      resolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)?.use { cursor ->
        if (cursor.moveToFirst()) {
          val idx = cursor.getColumnIndex(OpenableColumns.DISPLAY_NAME)
          if (idx >= 0) {
            val found = cursor.getString(idx)
            if (!found.isNullOrBlank()) displayName = found
          }
        }
      }
      val input = resolver.openInputStream(uri) ?: return null
      val out = ByteArrayOutputStream()
      input.use { stream ->
        val buf = ByteArray(16 * 1024)
        var total = 0
        while (true) {
          val n = stream.read(buf)
          if (n <= 0) break
          total += n
          if (total > MAX_ATTACHMENT_BYTES) return null
          out.write(buf, 0, n)
        }
      }
      val bytes = out.toByteArray()
      if (bytes.isEmpty()) return null
      JSONObject().apply {
        put("name", displayName.take(72))
        put("mimeType", mimeType)
        put("dataBase64", Base64.encodeToString(bytes, Base64.NO_WRAP))
      }
    } catch (_: Throwable) {
      null
    }
  }
}

class MbotsShareIntentModule(private val reactCtx: ReactApplicationContext) :
  ReactContextBaseJavaModule(reactCtx) {
  init { MbotsShareIntentHolder.attachReactContext(reactCtx) }
  override fun getName(): String = "MbotsShareIntent"
  @Deprecated("Overrides deprecated ReactContextBaseJavaModule.invalidate")
  @Suppress("DEPRECATION")
  override fun invalidate() {
    MbotsShareIntentHolder.attachReactContext(null)
    super.invalidate()
  }
  @ReactMethod
  fun getPendingShare(promise: Promise) {
    promise.resolve(MbotsShareIntentHolder.consumePendingJson())
  }
  @ReactMethod
  fun clearPendingShare(promise: Promise) {
    MbotsShareIntentHolder.clearPending()
    promise.resolve(true)
  }
  @ReactMethod
  fun addListener(@Suppress("UNUSED_PARAMETER") eventName: String) {}
  @ReactMethod
  fun removeListeners(@Suppress("UNUSED_PARAMETER") count: Double) {}
}

class MbotsShareIntentPackage : ReactPackage {
  @Suppress("DEPRECATION", "OVERRIDE_DEPRECATION")
  override fun createNativeModules(reactContext: ReactApplicationContext): List<NativeModule> =
    listOf(MbotsShareIntentModule(reactContext))
  override fun createViewManagers(reactContext: ReactApplicationContext): List<ViewManager<*, *>> =
    emptyList()
}
`;

/**
 * Local Expo config plugin for M Bots Mobile:
 * 1. Enables cleartext HTTP/WebSocket so private LAN Wi-Fi and Tailscale routes
 *    (`ws://192.168.x.x:48164/ws/mobile`) connect cleanly on Android 9-16.
 *    All session traffic over /ws/mobile is end-to-end encrypted with X25519 + ChaCha20-HMAC-SHA256.
 * 2. Declares and injects the opt-in Zero-Cloud Foreground Alert Service (`MbotsAlertService`,
 *    `FOREGROUND_SERVICE_DATA_SYNC`, Android 14/15 compliant) and its RN bridge module.
 * 3. Pins native Android builds to arm64-v8a so the release APK stays lean (< 45 MB budget).
 * 4. Pins CMake 3.31.6 (ships longPathAware Ninja 1.12+) so Windows New Architecture builds
 *    handle deep node_modules paths cleanly without hitting Win32 260-char MAX_PATH limits.
 */
module.exports = function withMbotsAndroidConfig(config) {
  config = withAndroidManifest(config, (mod) => {
    const app = mod.modResults.manifest.application?.[0];
    if (app && app.$) {
      app.$['android:usesCleartextTraffic'] = 'true';
    }
    if (app) {
      app.service = app.service ?? [];
      const alreadyDeclared = app.service.some(
        (s) => s?.$?.['android:name'] === '.MbotsAlertService',
      );
      if (!alreadyDeclared) {
        app.service.push({
          $: {
            'android:name': '.MbotsAlertService',
            'android:exported': 'false',
            'android:foregroundServiceType': 'dataSync',
          },
        });
      }
      // Bucket M.08: Register Android Share-to-M-Bots (`ACTION_SEND` & `ACTION_SEND_MULTIPLE`)
      const mainActivity = (app.activity ?? []).find(
        (a) => a?.$?.['android:name'] === '.MainActivity',
      );
      if (mainActivity) {
        mainActivity['intent-filter'] = mainActivity['intent-filter'] ?? [];
        const hasSend = mainActivity['intent-filter'].some((f) =>
          (f.action ?? []).some((a) => a?.$?.['android:name'] === 'android.intent.action.SEND'),
        );
        if (!hasSend) {
          mainActivity['intent-filter'].push({
            action: [{ $: { 'android:name': 'android.intent.action.SEND' } }],
            category: [{ $: { 'android:name': 'android.intent.category.DEFAULT' } }],
            data: [
              { $: { 'android:mimeType': 'text/plain' } },
              { $: { 'android:mimeType': 'image/*' } },
              { $: { 'android:mimeType': 'application/pdf' } },
              { $: { 'android:mimeType': '*/*' } },
            ],
          });
          mainActivity['intent-filter'].push({
            action: [{ $: { 'android:name': 'android.intent.action.SEND_MULTIPLE' } }],
            category: [{ $: { 'android:name': 'android.intent.category.DEFAULT' } }],
            data: [
              { $: { 'android:mimeType': 'image/*' } },
              { $: { 'android:mimeType': '*/*' } },
            ],
          });
        }
      }
    }
    return mod;
  });

  config = withDangerousMod(config, [
    'android',
    async (mod) => {
      const pkgDir = path.join(
        mod.modRequest.platformProjectRoot,
        'app',
        'src',
        'main',
        'java',
        'com',
        'mbots',
        'mobile',
      );
      fs.mkdirSync(pkgDir, { recursive: true });
      fs.writeFileSync(path.join(pkgDir, 'MbotsAlertService.kt'), ALERT_SERVICE_KT, 'utf8');
      fs.writeFileSync(
        path.join(pkgDir, 'MbotsForegroundAlertsModule.kt'),
        ALERTS_MODULE_KT,
        'utf8',
      );
      fs.writeFileSync(
        path.join(pkgDir, 'MbotsShareIntentModule.kt'),
        SHARE_INTENT_MODULE_KT,
        'utf8',
      );
      return mod;
    },
  ]);

  config = withMainApplication(config, (mod) => {
    const src = mod.modResults.contents;
    if (!src.includes('MbotsForegroundAlertsPackage()')) {
      mod.modResults.contents = src.replace(
        /PackageList\(this\)\.packages\.apply\s*\{/,
        (match) => `${match}\n          add(MbotsForegroundAlertsPackage())`,
      );
    }
    if (!mod.modResults.contents.includes('MbotsShareIntentPackage()')) {
      mod.modResults.contents = mod.modResults.contents.replace(
        /add\(MbotsForegroundAlertsPackage\(\)\)/,
        'add(MbotsForegroundAlertsPackage())\n          add(MbotsShareIntentPackage())',
      );
    }
    return mod;
  });

  config = withMainActivity(config, (mod) => {
    let src = mod.modResults.contents;
    if (!src.includes('import android.content.Intent')) {
      src = src.replace('import android.os.Build', 'import android.content.Intent\nimport android.os.Build');
    }
    if (!src.includes('MbotsShareIntentHolder.handleIncomingIntent')) {
      src = src.replace(
        'super.onCreate(null)',
        'super.onCreate(null)\n    MbotsShareIntentHolder.handleIncomingIntent(this, intent)',
      );
      src = src.replace(
        'override fun getMainComponentName()',
        'override fun onNewIntent(intent: Intent) {\n    super.onNewIntent(intent)\n    setIntent(intent)\n    MbotsShareIntentHolder.handleIncomingIntent(this, intent)\n  }\n\n  override fun getMainComponentName()',
      );
    }
    mod.modResults.contents = src;
    return mod;
  });

  config = withGradleProperties(config, (mod) => {
    const props = mod.modResults;
    const setProp = (key, value) => {
      const existing = props.find((p) => p.type === 'property' && p.key === key);
      if (existing) {
        existing.value = value;
      } else {
        props.push({ type: 'property', key, value });
      }
    };
    setProp('reactNativeArchitectures', 'arm64-v8a');
    return mod;
  });

  config = withAppBuildGradle(config, (mod) => {
    const contents = mod.modResults.contents;
    if (!contents.includes('version "3.31.6"')) {
      mod.modResults.contents = contents.replace(
        /namespace\s+'com\.mbots\.mobile'/,
        (match) =>
          `${match}\n    externalNativeBuild {\n        cmake {\n            version "3.31.6"\n        }\n    }`,
      );
    }
    return mod;
  });

  return config;
};
