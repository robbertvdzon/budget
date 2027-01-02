package nl.vdzon.budget.plan

import java.awt.BasicStroke
import java.awt.Color
import java.awt.Font
import java.awt.Graphics2D
import java.awt.RenderingHints
import java.awt.geom.Ellipse2D
import java.awt.geom.Line2D
import java.awt.geom.Path2D
import java.awt.geom.Rectangle2D
import java.awt.image.BufferedImage
import java.io.ByteArrayOutputStream
import java.math.BigDecimal
import java.time.temporal.ChronoUnit
import javax.imageio.ImageIO
import kotlin.math.ceil
import kotlin.math.floor

/** Tekent het verloop van een rekening als png; mailprogramma's tonen geen svg. */
object MailChart {
    const val WIDTH = 560
    const val HEIGHT = 190
    /** Scherp op een telefoon en niet te groot voor een mail. */
    private const val SCALE = 2
    private const val LEFT = 50.0
    private const val RIGHT = 12.0
    private const val TOP = 14.0
    private const val BOTTOM = 26.0
    private val INK = Color(0x17, 0x1a, 0x1f)
    private val MUTED = Color(0x5b, 0x64, 0x71)
    private val GRID = Color(0xe2, 0xe6, 0xec)
    private val LINE = Color(0x1f, 0x6f, 0xd0)
    private val LIMIT = Color(0xb4, 0x2a, 0x2b)
    private val months = listOf("jan", "feb", "mrt", "apr", "mei", "jun", "jul", "aug", "sep", "okt", "nov", "dec")
    private val steps = listOf(250, 500, 1000, 2000, 2500, 5000, 10_000, 20_000, 25_000, 50_000, 100_000, 250_000, 1_000_000)

    private fun font(style: Int, size: Int) = Font("Liberation Sans", style, size)

    fun describe(o: AccountOutlook): String = o.low.let { "Verwacht verloop van ${o.name}: laagste stand ${euro(it.balance)} op ${it.date.dayOfMonth} ${months[it.date.monthValue - 1]}, grens ${euro(o.limit)}" }

    fun png(o: AccountOutlook): ByteArray {
        val image = BufferedImage(WIDTH * SCALE, HEIGHT * SCALE, BufferedImage.TYPE_INT_RGB)
        val g = image.createGraphics()
        try { g.scale(SCALE.toDouble(), SCALE.toDouble()); draw(g, o) } finally { g.dispose() }
        return ByteArrayOutputStream().also { ImageIO.write(image, "png", it) }.toByteArray()
    }

    private fun draw(g: Graphics2D, o: AccountOutlook) {
        g.setRenderingHint(RenderingHints.KEY_ANTIALIASING, RenderingHints.VALUE_ANTIALIAS_ON)
        g.setRenderingHint(RenderingHints.KEY_TEXT_ANTIALIASING, RenderingHints.VALUE_TEXT_ANTIALIAS_ON)
        g.setRenderingHint(RenderingHints.KEY_STROKE_CONTROL, RenderingHints.VALUE_STROKE_PURE)
        g.color = Color.WHITE; g.fillRect(0, 0, WIDTH, HEIGHT)

        val values = o.points.map { it.balance.toDouble() }
        val high = maxOf(values.max(), o.limit.toDouble() * 1.5, 100.0)
        val deep = minOf(values.min(), 0.0)
        val step = (steps.firstOrNull { ceil(high / it) - floor(deep / it) <= 5 } ?: steps.last()).toDouble()
        val top = ceil(high / step) * step
        val floor = floor(deep / step) * step
        val first = o.points.first().date
        val span = ChronoUnit.DAYS.between(first, o.points.last().date).coerceAtLeast(1)
        fun x(day: Long) = LEFT + (WIDTH - LEFT - RIGHT) * day / span
        fun y(value: Double) = TOP + (HEIGHT - TOP - BOTTOM) * (top - value) / (top - floor)

        g.font = font(Font.PLAIN, 12); g.stroke = BasicStroke(1f)
        var mark = floor
        while (mark <= top + 1) {
            g.color = GRID; g.draw(Line2D.Double(LEFT, y(mark), WIDTH - RIGHT, y(mark)))
            val text = euro(BigDecimal(mark)).replace("€\u00a0", "")
            g.color = MUTED; g.drawString(text, (LEFT - 6 - g.fontMetrics.stringWidth(text)).toFloat(), (y(mark) + 4).toFloat())
            mark += step
        }
        o.points.forEachIndexed { i, p ->
            if (i != 0 && p.date.dayOfMonth != 1) return@forEachIndexed
            val at = x(i.toLong())
            if (i != 0) { g.color = GRID; g.draw(Line2D.Double(at, TOP, at, HEIGHT - BOTTOM)) }
            // Een maand waar nog maar een paar dagen van in beeld is, krijgt geen naam: die zou over de volgende of de rand vallen.
            val room = x(minOf(span, i + (p.date.lengthOfMonth() - p.date.dayOfMonth + 1).toLong())) - at
            val text = months[p.date.monthValue - 1]
            g.color = MUTED; if (room > g.fontMetrics.stringWidth(text) + 6) g.drawString(text, (at + 3).toFloat(), (HEIGHT - 8).toFloat())
        }

        // Een stand geldt tot de volgende boeking, dus een trap en geen schuine lijn.
        val path = Path2D.Double()
        val taken = mutableListOf<Rectangle2D>()
        values.forEachIndexed { i, v ->
            val at = x(i.toLong())
            if (i == 0) path.moveTo(at, y(v)) else {
                val before = y(values[i - 1])
                path.lineTo(at, before); path.lineTo(at, y(v))
                taken += Rectangle2D.Double(x(i - 1L), before - 1, at - x(i - 1L) + 1, 2.0)
                taken += Rectangle2D.Double(at - 1, minOf(before, y(v)), 2.0, Math.abs(before - y(v)) + 1)
            }
        }
        val limitY = y(o.limit.toDouble())
        taken += Rectangle2D.Double(LEFT, limitY - 1, WIDTH - LEFT - RIGHT, 2.0)
        g.color = LIMIT; g.stroke = BasicStroke(1.2f, BasicStroke.CAP_BUTT, BasicStroke.JOIN_MITER, 10f, floatArrayOf(5f, 4f), 0f)
        g.draw(Line2D.Double(LEFT, limitY, WIDTH - RIGHT, limitY))
        g.color = LINE; g.stroke = BasicStroke(2f, BasicStroke.CAP_ROUND, BasicStroke.JOIN_ROUND); g.draw(path)

        val low = values.indices.minBy { values[it] }
        val dotX = x(low.toLong()); val dotY = y(values[low])
        g.color = Color.WHITE; g.fill(Ellipse2D.Double(dotX - 7, dotY - 7, 14.0, 14.0))
        g.color = LINE; g.fill(Ellipse2D.Double(dotX - 5, dotY - 5, 10.0, 10.0))
        taken += Rectangle2D.Double(dotX - 7, dotY - 7, 14.0, 14.0)

        /** Zet de tekst op de eerste plek waar hij nergens overheen valt, en anders waar het het minst stoort. */
        fun label(text: String, font: Font, color: Color, spots: List<Pair<Double, Double>>) {
            g.font = font
            val width = g.fontMetrics.stringWidth(text).toDouble()
            fun box(s: Pair<Double, Double>) = Rectangle2D.Double(s.first.coerceIn(LEFT + 2, WIDTH - RIGHT - width), (s.second - font.size).coerceIn(1.0, HEIGHT - BOTTOM - font.size - 2), width, font.size + 2.0)
            val best = spots.map(::box).minBy { b -> taken.count { it.intersects(b) } }
            taken += best
            g.color = color; g.drawString(text, best.x.toFloat(), (best.y + font.size - 1).toFloat())
        }
        val bold = font(Font.BOLD, 13)
        val text = "laagst ${euro(values[low].toBigDecimal())} op ${o.points[low].date.dayOfMonth} ${months[o.points[low].date.monthValue - 1]}"
        val width = g.getFontMetrics(bold).stringWidth(text)
        label(text, bold, INK, listOf(20.0, -10.0, 36.0, -26.0, 52.0, -42.0, -60.0, -80.0).flatMap { dy -> listOf(dotX + 9 to dotY + dy, dotX - 9 - width to dotY + dy, dotX - width / 2 to dotY + dy) })
        val limit = "grens ${euro(o.limit)}"
        val small = font(Font.PLAIN, 12)
        val far = WIDTH - RIGHT - g.getFontMetrics(small).stringWidth(limit)
        label(limit, small, MUTED, listOf(LEFT + 4 to limitY - 4, far to limitY - 4, (LEFT + far) / 2 to limitY - 4, LEFT + 4 to limitY + 14, far to limitY + 14))
    }
}
