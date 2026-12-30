package com.cocos.game

import android.graphics.Color
import android.text.Editable
import android.text.InputFilter
import android.text.InputType
import android.text.TextWatcher
import android.view.Gravity
import android.view.View
import android.view.inputmethod.EditorInfo
import android.widget.EditText
import android.widget.TextView
import io.github.hdppppppp.doudizhu.R
import org.json.JSONArray
import org.json.JSONObject
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

private enum class Goods(val id: String, val art: Int, val tile: Int, val preview: Int = art) {
    ROUND("recorder-round", R.drawable.shop_round, R.drawable.shop_blue),
    DAY("recorder-day", R.drawable.shop_day, R.drawable.shop_purple),
    DAILY("daily", R.drawable.shop_gift, R.drawable.shop_gold),
    LOTUS("frame-lotus", R.drawable.shop_lotus, R.drawable.shop_blue, R.drawable.shop_lotus_avatar),
    NEON("frame-neon", R.drawable.shop_neon, R.drawable.shop_purple, R.drawable.shop_neon_avatar),
    BUNNY("frame-bunny", R.drawable.shop_bunny, R.drawable.shop_pink, R.drawable.shop_bunny_avatar)
}

internal fun shopAvatar(wallet: JSONObject?): Int {
    val equipped = wallet?.optJSONObject("avatarFrames")?.optString("equipped")
    return Goods.values().firstOrNull { it.id == equipped && it.preview != it.art }?.preview ?: R.drawable.lobby_user
}

/** The server supplies prices and ownership. Only display items with local artwork and an action. */
internal class ShopView(private val page: RoomBoard, private val wallet: JSONObject?, private val synced: Boolean) {
    private val available = wallet?.optLong("available") ?: 0L
    private val inventory = wallet?.optJSONObject("recorder")
    private val frames = wallet?.optJSONObject("avatarFrames")
    private val daily = wallet?.optBoolean("dailyAvailable") == true
    private val accent = 0xff265598.toInt()
    private val teal = 0xff12684f.toInt()
    private val pale = 0xffe6f2ff.toInt()
    private val white = Color.WHITE

    private data class Item(val goods: Goods, val name: String, val price: Long, val owned: Boolean = false,
                            val equipped: Boolean = false)

    private fun number(value: Long) = String.format(Locale.US, "%,d", value)

    private fun catalog(): List<Item> {
        val recorders = wallet?.optJSONArray("products") ?: JSONArray()
        val styles = frames?.optJSONArray("products") ?: JSONArray()
        val owned = frames?.optJSONArray("owned") ?: JSONArray()
        return Goods.values().mapNotNull { goods ->
            if (goods == Goods.DAILY) {
                return@mapNotNull if (wallet?.has("dailyAmount") == true) Item(goods, "每日赠豆", 0L) else null
            }
            val products = if (goods == Goods.ROUND || goods == Goods.DAY) recorders else styles
            val product = (0 until products.length()).mapNotNull { products.optJSONObject(it) }
                .firstOrNull { it.optString("id") == goods.id } ?: return@mapNotNull null
            val price = product.optLong("price")
            if (price <= 0) return@mapNotNull null
            val name = when (goods) {
                Goods.ROUND -> "单局记牌器"
                Goods.DAY -> "全天记牌器"
                else -> product.getString("name")
            }
            Item(goods, name, price, (0 until owned.length()).any { owned.optString(it) == goods.id },
                frames?.optString("equipped") == goods.id)
        }
    }

    fun show(productId: String, quantity: String, pending: Boolean, opening: Boolean, onSelect: (String) -> Unit,
             onQuantity: (String) -> Unit, onBuy: (String, Int) -> Unit, onEquip: (String?) -> Unit,
             onDaily: () -> Unit, onRefresh: () -> Unit): TextView {
        page.art(R.drawable.shop_icon, 228, 21, 88, 61)
        page.label("商城", 314, 12, 126, 78, 44, white, true).setShadowLayer(4f, 0f, 3f, 0xb51a477e.toInt())
        panel(720, 21, 350, 62, 0xcb194477.toInt(), 0x66ffffff, 26f)
        page.art(R.drawable.shop_bean, 735, 31, 42, 42)
        val balance = if (synced) number(available) else "—"
        page.label("可用金豆  $balance", 782, 21, 278, 62, if (balance.length > 12) 18 else 25,
            0xffffebae.toInt(), true)
        page.linkButton("刷新", 1086, 20, 149, 64, 26, onRefresh).apply {
            isEnabled = !opening
            background = page.shape(0xc51a477e.toInt(), 0x88ffffff.toInt(), 28f)
            setTextColor(white)
        }
        panel(40, 115, 1200, 582, 0x67224d94, Color.TRANSPARENT, 22f)
        panel(40, 108, 1200, 582, 0xf5f2faff.toInt(), white, 22f)
        panel(794, 132, 420, 496, white, 0xffc0dbf6.toInt(), 16f)
        val items = catalog()
        val benefitsKnown = synced && (!opening || sameBeanDay(wallet?.optLong("serverTime") ?: 0L))
        val selected = items.find { it.goods.id == productId } ?: if (pending) null else items.firstOrNull()
        items.forEachIndexed { index, item ->
            val y = if (items.size <= 3) 260 else 132 + 258 * (index / 3)
            tile(item, 66 + 240 * (index % 3), y, item == selected, pending, benefitsKnown) { onSelect(item.goods.id) }
        }
        val tip = when {
            opening && (!synced || selected == null) -> ""
            pending -> "上次购买结果待确认，重试不会重复扣豆"
            !synced || selected == null -> "商城暂未同步，请刷新重试"
            selected.goods == Goods.DAILY -> "商城和「我的金豆」每天合计可领取一次"
            selected.goods == Goods.ROUND || selected.goods == Goods.DAY -> "开局自动启用记牌器，全天卡有效时不扣局数"
            else -> "已拥有的头像框可随时免费切换或卸下"
        }
        val note = page.label(tip, 66, 637, 1148, 46, 22, if (synced && !pending) page.muted else page.danger)
        if (opening && selected == null) {
            if (items.isEmpty()) repeat(6) { i -> page.placeholder(66 + 240 * (i % 3), 132 + 258 * (i / 3), 220, 238) }
            page.placeholder(879, 158, 250, 34)
            page.placeholder(935, 205, 138, 138)
        } else if (selected == null) {
            page.label("暂无商品信息", 815, 235, 378, 80, 31, page.muted, true)
            if (!pending) page.action("重新加载", 820, 333, 368, 82, 30, click = onRefresh)
        } else {
            page.label(selected.name, 813, 148, 382, 52, 33, page.ink, true)
            page.art(selected.goods.preview, 935, 205, 138, 138)
            details(selected)
        }
        // Keep the exact pending order available even after an ownership push or a catalog change.
        fun controls() {
            when {
                pending -> {
                    page.label("本次购买  $quantity 份", 811, 466, 386, 56, 25, accent, true)
                    action("重试确认购买结果", true) { onBuy(productId, quantity.toInt()) }
                }
                selected == null -> if (opening) page.placeholder(818, 531, 372, 74)
                selected.goods == Goods.DAILY -> action(when {
                    !benefitsKnown -> "每日赠豆"
                    daily -> "免费领取"
                    else -> "今日已领取"
                }, synced && daily, onDaily)
                selected.owned -> action(if (selected.equipped) "卸下头像框" else "佩戴头像框", synced) {
                    onEquip(if (selected.equipped) null else selected.goods.id)
                }
                else -> purchase(selected, quantity, onQuantity, onBuy)
            }
        }
        if (opening) page.preview { controls() } else controls()
        return note
    }

    private fun panel(x: Int, y: Int, w: Int, h: Int, color: Int, border: Int, radius: Float) {
        page.place(View(page.context).apply { background = page.shape(color, border, radius) }, x, y, w, h)
    }

    private fun tile(item: Item, x: Int, y: Int, selected: Boolean, locked: Boolean, benefitsKnown: Boolean,
                     click: () -> Unit) {
        panel(x - 4, y - 3, 228, 246, if (selected) 0xffffbc26.toInt() else 0x55325793,
            if (selected) 0xffffe992.toInt() else Color.TRANSPARENT, 6f)
        page.art(item.goods.tile, x, y, 220, 238)
        if (selected) page.label("✓", x + 190, y - 5, 36, 36, 25, white, true).apply {
            background = page.shape(0xffed810b.toInt(), white, 24f)
            importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_NO
        }
        page.label(item.name, x + 6, y + 8, 208, 42, 26, page.ink, true).importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_NO
        page.art(item.goods.art, x + 51, y + 54, 118, 118)
        val badge = when {
            item.goods == Goods.DAILY && !benefitsKnown -> "+" + number(wallet?.optLong("dailyAmount") ?: 0L)
            item.goods == Goods.DAILY -> if (daily) "免费领取" else "今日已领"
            item.equipped -> "佩戴中"
            item.owned -> "已拥有"
            else -> null
        }
        panel(x + 27, y + 183, 166, 42, 0xcbffffff.toInt(), Color.TRANSPARENT, 24f)
        if (badge == null) page.art(R.drawable.shop_bean, x + 46, y + 188, 32, 32)
        page.label(badge ?: number(item.price), x + if (badge == null) 76 else 27, y + 183,
            if (badge == null) 101 else 166, 42, 24, if (badge == null) accent else teal, true)
            .importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_NO
        page.linkButton("", x, y, 220, 238, 20, click).apply {
            isSelected = selected
            isEnabled = !locked
            contentDescription = item.name + "，" + (badge ?: "${number(item.price)} 金豆")
        }
    }

    private fun details(item: Item) {
        val (status, description) = when (item.goods) {
            Goods.ROUND -> "剩余 ${number(inventory?.optLong("rounds") ?: 0)} 局" to "每份可用 1 局，局数长期保留"
            Goods.DAY -> {
                val expiry = inventory?.optLong("expiresAt") ?: 0L
                val date = SimpleDateFormat("yyyy-MM-dd HH:mm", Locale.CHINA).format(Date(expiry))
                val state = if (inventory?.optBoolean("dayActive") == true) "有效至 $date" else "当前未开通"
                state to "每份 24 小时，不限局数\n重复购买可延长有效期"
            }
            Goods.DAILY -> "+${number(wallet?.optLong("dailyAmount") ?: 0)} 金豆" to "每天可免费领取一次"
            else -> "永久头像框" to "显示在大厅、账号页和\n好友房自己的座位上"
        }
        page.label(status, 816, 351, 376, 43, 23, accent, true).background = page.shape(pale, radius = 18f)
        page.label(description, 811, 396, 386, 65, 22, page.muted, lines = 2)
    }

    private fun action(title: String, enabled: Boolean, click: () -> Unit) =
        page.action(title, 818, 531, 372, 82, 27, click = click).apply {
            isEnabled = enabled
            alpha = if (enabled) 1f else .5f
        }

    private fun purchase(item: Item, initial: String, onQuantity: (String) -> Unit, onBuy: (String, Int) -> Unit) {
        val bulk = item.goods == Goods.ROUND || item.goods == Goods.DAY
        var count = 1
        val buy = action(if (bulk) "确认购买" else "购买并佩戴", false) { onBuy(item.goods.id, count) }
        if (!bulk) {
            page.label("售价  ${number(item.price)} 金豆", 811, 466, 386, 56, 25, accent, true)
        }
        fun update(value: String) {
            count = value.toIntOrNull() ?: 0
            val cost = item.price * count
            val valid = count in 1..999
            buy.isEnabled = synced && valid && cost <= available
            buy.alpha = if (buy.isEnabled) 1f else .5f
            buy.text = when {
                !synced -> "请先刷新"
                !valid -> "请输入 1–999"
                cost > available -> "金豆不足"
                bulk -> "购买  ·  ${number(cost)} 金豆"
                else -> "购买并佩戴"
            }
            buy.contentDescription = "${buy.text}，${item.name}，共 ${number(cost)} 金豆"
        }
        if (!bulk) { update("1"); return }
        val field = EditText(page.context).apply {
            isSingleLine = true
            inputType = InputType.TYPE_CLASS_NUMBER
            imeOptions = EditorInfo.IME_FLAG_NO_EXTRACT_UI or EditorInfo.IME_ACTION_DONE
            filters = arrayOf(InputFilter.LengthFilter(3))
            gravity = Gravity.CENTER
            setTextColor(page.ink)
            background = page.shape(pale, 0xffb7d6ed.toInt(), 12f)
            contentDescription = "购买数量，1 至 999"
            setText(initial)
            setSelectAllOnFocus(true)
            addTextChangedListener(object : TextWatcher {
                override fun beforeTextChanged(s: CharSequence?, start: Int, count: Int, after: Int) {}
                override fun onTextChanged(s: CharSequence?, start: Int, before: Int, count: Int) {}
                override fun afterTextChanged(s: Editable?) {
                    onQuantity(s.toString())
                    update(s.toString())
                }
            })
        }
        page.place(field, 943, 464, 122, 60, 28)
        page.linkButton("−", 849, 462, 84, 64, 35) {
            field.setText((count - 1).coerceIn(1, 999).toString())
        }.contentDescription = "减少数量"
        page.linkButton("＋", 1075, 462, 84, 64, 33) {
            field.setText((count + 1).coerceIn(1, 999).toString())
        }.contentDescription = "增加数量"
        update(initial)
    }
}
