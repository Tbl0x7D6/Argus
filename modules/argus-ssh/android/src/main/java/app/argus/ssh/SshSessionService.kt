package app.argus.ssh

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

// One service protects the process that owns the live Rust transports. It
// never opens a connection, stores a credential or restarts a stopped task.
class SshSessionService : Service() {
  companion object {
    private const val CHANNEL = "argus.ssh"
    private const val ID = 3117

    fun setActive(context: Context, active: Boolean): Boolean {
      val intent = Intent(context, SshSessionService::class.java)
      return try {
        if (!active) context.stopService(intent)
        else if (Build.VERSION.SDK_INT >= 26) context.startForegroundService(intent)
        else context.startService(intent)
        true
      } catch (_: IllegalStateException) {
        // The user may have left the Activity before the handshake finished.
        false
      } catch (_: SecurityException) {
        false
      }
    }
  }

  override fun onCreate() {
    super.onCreate()
    val builder = if (Build.VERSION.SDK_INT >= 26) {
      val channel = NotificationChannel(CHANNEL, "SSH 连接", NotificationManager.IMPORTANCE_LOW)
      channel.setShowBadge(false)
      getSystemService(NotificationManager::class.java).createNotificationChannel(channel)
      Notification.Builder(this, CHANNEL)
    } else {
      @Suppress("DEPRECATION")
      Notification.Builder(this)
    }
    packageManager.getLaunchIntentForPackage(packageName)?.let { launch ->
      launch.addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP)
      builder.setContentIntent(PendingIntent.getActivity(this, 0, launch, PendingIntent.FLAG_IMMUTABLE))
    }
    val note = builder.setSmallIcon(R.drawable.argus_ssh_status)
      .setContentTitle("SSH 已连接")
      .setContentText("点按返回 Argus 管理连接")
      .setCategory(Notification.CATEGORY_SERVICE)
      .setOngoing(true)
      .setShowWhen(false)
      .setOnlyAlertOnce(true)
      .build()
    try {
      if (Build.VERSION.SDK_INT >= 34) {
        startForeground(ID, note, ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE)
      } else {
        startForeground(ID, note)
      }
    } catch (_: IllegalStateException) {
      stopSelf()
    } catch (_: SecurityException) {
      stopSelf()
    }
  }

  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int = START_NOT_STICKY
  override fun onBind(intent: Intent?): IBinder? = null
}
