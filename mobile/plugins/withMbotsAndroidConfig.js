const fs = require('fs');
const path = require('path');
const {
  withAndroidManifest,
  withAppBuildGradle,
  withDangerousMod,
  withGradleProperties,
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
