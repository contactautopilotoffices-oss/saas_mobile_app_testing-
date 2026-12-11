package com.autopilotoffices.fms.livecard

import android.annotation.SuppressLint
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.graphics.Color
import android.graphics.Typeface
import android.net.Uri
import android.os.Build
import android.text.SpannableString
import android.text.Spanned
import android.text.style.ForegroundColorSpan
import android.text.style.StyleSpan
import android.view.View
import android.widget.RemoteViews
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.ContextCompat
import com.autopilotoffices.fms.R
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import com.facebook.react.bridge.ReadableMap

/**
 * Live ticket notification card drawn with our own layout (owner 2026-11-24: "the notification UI is too
 * simple — check how Rapido / Blinkit do it"). Matches Figma 08 frames 05 / 06 / 07 / 12: icon tile, big
 * headline, ticket line, a stage track with a "you are here" marker, stage labels and two pill buttons.
 *
 * Notifee can only fill Android's standard template, so this card is posted directly with
 * NotificationCompat + DecoratedCustomViewStyle (the same technique delivery apps use). JS side:
 * lib/liveTickets/liveCard.ts; lib/liveTickets/tracker.ts falls back to the Notifee card on builds without
 * this module. Taps open the app's own deep link (autopilot://property/<pid>/tickets/<id>?action=…), which
 * the ticket screen already handles (markOpened, action=photo / validate).
 */
class LiveCardModule(private val ctx: ReactApplicationContext) : ReactContextBaseJavaModule(ctx) {

  override fun getName() = NAME

  private val lines = intArrayOf(R.id.lc_l0, R.id.lc_r0, R.id.lc_l1, R.id.lc_r1, R.id.lc_l2, R.id.lc_r2, R.id.lc_l3, R.id.lc_r3, R.id.lc_l4, R.id.lc_r4)
  private val dots = intArrayOf(R.id.lc_dot0, R.id.lc_dot1, R.id.lc_dot2, R.id.lc_dot3, R.id.lc_dot4)
  private val marks = intArrayOf(R.id.lc_mark0, R.id.lc_mark1, R.id.lc_mark2, R.id.lc_mark3, R.id.lc_mark4)
  private val labels = intArrayOf(R.id.lc_lab0, R.id.lc_lab1, R.id.lc_lab2, R.id.lc_lab3, R.id.lc_lab4)

  /**
   * o: ticketId, propertyId, channelId, title, sub, line?, number?, stage (0–4), stageLabels (5),
   *    progress (0–100), critical?, deadlineMs? (system countdown in the header), contentAction?,
   *    primary?: { label, action }, secondary?: { label, action }
   */
  @SuppressLint("MissingPermission")
  @ReactMethod
  fun show(o: ReadableMap, promise: Promise) {
    try {
      val ticketId = o.getString("ticketId") ?: return promise.reject("E_ARGS", "ticketId missing")
      val propertyId = o.getString("propertyId") ?: ""
      val channelId = o.getString("channelId") ?: "ticket_live_v2"
      val title = o.getString("title") ?: ""
      val sub = o.getString("sub") ?: ""
      val line = if (o.hasKey("line")) o.getString("line") ?: "" else ""
      val stage = if (o.hasKey("stage")) o.getInt("stage").coerceIn(0, 4) else 0
      val progress = if (o.hasKey("progress")) o.getInt("progress").coerceIn(0, 100) else stage * 25
      val critical = o.hasKey("critical") && o.getBoolean("critical")
      val deadline = if (o.hasKey("deadlineMs") && !o.isNull("deadlineMs")) o.getDouble("deadlineMs").toLong() else 0L
      val stageNames = o.getArray("stageLabels")?.toArrayList()?.map { it.toString() } ?: listOf("Raised", "Assigned", "Working", "Check", "Done")

      val headline = styled(title, critical)
      // Ticket number as its own badge (owner 2026-11-24: "the ticket number is showing simple").
      val number = (if (o.hasKey("number")) o.getString("number") else null)?.trim().orEmpty()

      // Collapsed card.
      val small = RemoteViews(ctx.packageName, R.layout.live_card_small)
      small.setTextViewText(R.id.lc_title, headline)
      small.setTextViewText(R.id.lc_sub, sub)
      small.setProgressBar(R.id.lc_progress, 100, progress, false)
      bindNumber(small, number)

      // Expanded card.
      val big = RemoteViews(ctx.packageName, R.layout.live_card_big)
      big.setTextViewText(R.id.lc_title, headline)
      big.setTextViewText(R.id.lc_sub, sub)
      bindNumber(big, number)
      for (i in 0..4) {
        // Track: done up to the current stage, its own left half included; the rest still to do.
        val leftDone = i <= stage
        val rightDone = i < stage
        big.setImageViewResource(lines[i * 2], if (leftDone) R.drawable.lc_line_done else R.drawable.lc_line_todo)
        big.setImageViewResource(lines[i * 2 + 1], if (rightDone) R.drawable.lc_line_done else R.drawable.lc_line_todo)
        if (i == 0) big.setViewVisibility(lines[0], View.INVISIBLE)
        if (i == 4) big.setViewVisibility(lines[9], View.INVISIBLE)
        big.setImageViewResource(dots[i], if (i <= stage) R.drawable.lc_dot_done else R.drawable.lc_dot_todo)
        big.setViewVisibility(dots[i], if (i == stage) View.GONE else View.VISIBLE)
        big.setViewVisibility(marks[i], if (i == stage) View.VISIBLE else View.GONE)
        val name = stageNames.getOrElse(i) { "" }
        val label = SpannableString(name)
        if (i == stage) label.setSpan(StyleSpan(Typeface.BOLD), 0, name.length, Spanned.SPAN_EXCLUSIVE_EXCLUSIVE)
        big.setTextViewText(labels[i], label)
        setTextColorRes(big, labels[i], if (i <= stage) R.color.lc_label_now else R.color.lc_label_todo)
      }
      if (line.isNotBlank()) {
        big.setTextViewText(R.id.lc_line, line)
        big.setViewVisibility(R.id.lc_line, View.VISIBLE)
      }
      val primary = if (o.hasKey("primary") && !o.isNull("primary")) o.getMap("primary") else null
      val secondary = if (o.hasKey("secondary") && !o.isNull("secondary")) o.getMap("secondary") else null
      bindButton(big, R.id.lc_btn_primary, primary, ticketId, propertyId, 1)
      bindButton(big, R.id.lc_btn_secondary, secondary, ticketId, propertyId, 2)
      if (primary == null && secondary == null) big.setViewVisibility(R.id.lc_buttons, View.GONE)

      val contentAction = if (o.hasKey("contentAction")) o.getString("contentAction") ?: "open" else "open"
      val builder = NotificationCompat.Builder(ctx, channelId)
        .setSmallIcon(smallIcon())
        .setColor(Color.parseColor("#1D4E56"))
        .setStyle(NotificationCompat.DecoratedCustomViewStyle())
        .setCustomContentView(small)
        .setCustomBigContentView(big)
        // Plain text too: read aloud by TalkBack and used where custom views are not shown.
        .setContentTitle(title)
        .setContentText(sub)
        .setOngoing(true)
        .setAutoCancel(false)
        .setOnlyAlertOnce(true)
        .setCategory(NotificationCompat.CATEGORY_PROGRESS)
        .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
        .setContentIntent(pending(ticketId, propertyId, contentAction, 0))
      if (deadline > System.currentTimeMillis()) {
        // Android ticks the countdown itself in the card header, even with the app closed.
        builder.setWhen(deadline).setShowWhen(true).setUsesChronometer(true).setChronometerCountDown(true)
      } else {
        builder.setShowWhen(false)
      }
      builder.extras.putString("liveTicketId", ticketId)
      builder.extras.putString("livePropertyId", propertyId)

      NotificationManagerCompat.from(ctx).notify(TAG, notifIdOf(ticketId), builder.build())
      promise.resolve(true)
    } catch (e: SecurityException) {
      promise.resolve(false) // notifications not allowed
    } catch (e: Exception) {
      promise.reject("E_LIVE_CARD", e.message, e)
    }
  }

  @ReactMethod
  fun cancel(ticketId: String, promise: Promise) {
    try {
      NotificationManagerCompat.from(ctx).cancel(TAG, notifIdOf(ticketId))
      promise.resolve(true)
    } catch (e: Exception) {
      promise.resolve(false)
    }
  }

  /** Ticket ids of the live cards this module is showing (so sync can end stale ones). */
  @ReactMethod
  fun shownIds(promise: Promise) {
    val out = Arguments.createArray()
    try {
      val nm = ctx.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
      for (sbn in nm.activeNotifications) {
        if (sbn.tag != TAG) continue
        sbn.notification.extras?.getString("liveTicketId")?.let { out.pushString(it) }
      }
    } catch (_: Exception) {
    }
    promise.resolve(out)
  }

  private fun bindNumber(v: RemoteViews, number: String) {
    if (number.isBlank()) {
      v.setViewVisibility(R.id.lc_num, View.GONE)
      return
    }
    v.setTextViewText(R.id.lc_num, number)
    v.setViewVisibility(R.id.lc_num, View.VISIBLE)
  }

  private fun bindButton(v: RemoteViews, id: Int, b: ReadableMap?, ticketId: String, propertyId: String, slot: Int) {
    val label = b?.getString("label")
    if (b == null || label.isNullOrBlank()) {
      v.setViewVisibility(id, View.GONE)
      return
    }
    v.setTextViewText(id, label)
    v.setViewVisibility(id, View.VISIBLE)
    v.setOnClickPendingIntent(id, pending(ticketId, propertyId, b.getString("action") ?: "open", slot))
  }

  /** The ticket screen's deep link; "complete" only opens the ticket (completing is never automatic). */
  private fun pending(ticketId: String, propertyId: String, action: String, slot: Int): PendingIntent {
    val q = if (action == "photo" || action == "validate") "?action=$action" else ""
    val uri = Uri.parse("autopilot://property/$propertyId/tickets/$ticketId$q")
    val intent = Intent(Intent.ACTION_VIEW, uri).apply {
      setPackage(ctx.packageName)
      addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP)
    }
    val flags = PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
    return PendingIntent.getActivity(ctx, notifIdOf(ticketId) * 31 + slot, intent, flags)
  }

  /** Headline in bold; critical tickets in red. */
  private fun styled(text: String, critical: Boolean): CharSequence {
    val s = SpannableString(text)
    if (critical) s.setSpan(ForegroundColorSpan(Color.parseColor("#DC2626")), 0, text.length, Spanned.SPAN_EXCLUSIVE_EXCLUSIVE)
    return s
  }

  /** Colour from a resource, resolved by the shade (light / dark) on Android 12+. */
  private fun setTextColorRes(v: RemoteViews, id: Int, res: Int) {
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) v.setColor(id, "setTextColor", res)
    else v.setTextColor(id, ContextCompat.getColor(ctx, res))
  }

  private fun smallIcon(): Int {
    val id = ctx.resources.getIdentifier("notification_icon", "drawable", ctx.packageName)
    return if (id != 0) id else ctx.applicationInfo.icon
  }

  companion object {
    const val NAME = "LiveTicketCard"
    const val TAG = "live_ticket_card"
    fun notifIdOf(ticketId: String) = ("tkt-live-$ticketId").hashCode()
  }
}
