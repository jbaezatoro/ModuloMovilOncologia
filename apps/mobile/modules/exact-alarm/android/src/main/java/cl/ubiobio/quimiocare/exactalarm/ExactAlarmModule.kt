package cl.ubiobio.quimiocare.exactalarm

import android.app.AlarmManager
import android.content.ActivityNotFoundException
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.provider.Settings
import expo.modules.kotlin.exception.Exceptions
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

/**
 * Permiso de alarmas exactas («Alarmas y recordatorios»). Desde Android 14, SCHEDULE_EXACT_ALARM
 * viene negado al instalar la app, y sin él expo-notifications programa avisos que pueden atrasarse.
 */
class ExactAlarmModule : Module() {
  private val context: Context
    get() = appContext.reactContext ?: throw Exceptions.ReactContextLost()

  override fun definition() = ModuleDefinition {
    Name("ExactAlarm")

    // Antes de Android 12 las alarmas exactas no necesitan permiso.
    Function("canScheduleExactAlarms") {
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
        val alarmManager = context.getSystemService(Context.ALARM_SERVICE) as AlarmManager
        alarmManager.canScheduleExactAlarms()
      } else {
        true
      }
    }

    AsyncFunction("openExactAlarmSettings") {
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
        val packageUri = Uri.parse("package:" + context.packageName)
        try {
          context.startActivity(
            Intent(Settings.ACTION_REQUEST_SCHEDULE_EXACT_ALARM)
              .setData(packageUri)
              .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
          )
        } catch (e: ActivityNotFoundException) {
          // Algunos fabricantes no tienen la pantalla «Alarmas y recordatorios». En ese caso se abren
          // los ajustes de la app, donde el paciente puede darlo.
          context.startActivity(
            Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS)
              .setData(packageUri)
              .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
          )
        }
      }
      null
    }
  }
}
