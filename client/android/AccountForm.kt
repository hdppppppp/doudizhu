package com.cocos.game

import android.graphics.Color
import android.graphics.Typeface
import android.os.Build
import android.text.Editable
import android.text.InputType
import android.text.TextWatcher
import android.text.method.PasswordTransformationMethod
import android.view.Gravity
import android.view.View
import android.view.inputmethod.EditorInfo
import android.view.inputmethod.InputMethodManager
import android.widget.EditText
import io.github.hdppppppp.doudizhu.R

/** Passwords live only in this screen and the single in-flight request. */
internal class AccountForm(
    private val board: RoomBoard,
    private val create: Boolean,
    initialName: String,
    changeMode: (String) -> Unit,
    private val authenticate: (String, String) -> Unit
) {
    private val username: EditText
    private val password: EditText
    private var revealed = false
    private var errorField: EditText? = null
    private var pending = false

    init {
        board.heading(if (create) "注册账号" else "账号登录",
            if (create) R.drawable.room_register else R.drawable.room_login)
        username = input(false, 224)
        password = input(true, 332)
        username.setText(initialName)
        username.setSelection(username.length())
    }

    private val eye = board.art(R.drawable.room_hidden, 1089, 352, 47, 47)
    private val toggle = board.linkButton("", 1070, 332, 87, 87, 22) {
        if (!pending) displayPassword(!revealed)
    }.apply { contentDescription = "显示密码" }

    val note = board.label("", 676, 419, 492, 54, 22, board.danger, true, 2)
    private val submitLabel = if (create) "创建账号" else "登录"
    private val submit = board.action(submitLabel, 697, 472, size = 40) { validate() }
    private val switch = board.linkButton(if (create) "返回登录" else "注册账号",
        if (create) 912 else 925, 561, 154, 74, 28) {
        if (!pending) {
            password.text.clear()
            changeMode(username.text.toString())
        }
    }

    init {
        board.label(if (create) "已有账号？" else "还没有账号？",
            if (create) 751 else 740, 565, 181, 64, 25, board.muted)
        username.setOnEditorActionListener { _, action, _ ->
            action == EditorInfo.IME_ACTION_NEXT && password.requestFocus()
        }
        password.setOnEditorActionListener { _, action, _ ->
            if (action == EditorInfo.IME_ACTION_DONE) { validate(); true } else false
        }
        listOf(username, password).forEach { field ->
            field.setOnFocusChangeListener { _, _ -> outline(field) }
            field.addTextChangedListener(object : TextWatcher {
                override fun beforeTextChanged(s: CharSequence?, start: Int, count: Int, after: Int) = Unit
                override fun onTextChanged(s: CharSequence?, start: Int, before: Int, count: Int) = Unit
                override fun afterTextChanged(s: Editable?) {
                    if (note.text.isNotEmpty() && !pending) clearError()
                }
            })
        }
    }

    private fun input(secret: Boolean, y: Int): EditText {
        val field = EditText(board.context).apply {
            contentDescription = if (secret) "密码" else "用户名"
            hint = when {
                secret && create -> "密码（8～128 位）"
                secret -> "请输入密码"
                create -> "用户名（3～20 位）"
                else -> "请输入用户名"
            }
            isSaveEnabled = false
            isSingleLine = true
            inputType = InputType.TYPE_CLASS_TEXT or (if (secret) InputType.TYPE_TEXT_VARIATION_PASSWORD
                else InputType.TYPE_TEXT_FLAG_NO_SUGGESTIONS)
            imeOptions = EditorInfo.IME_FLAG_NO_EXTRACT_UI or EditorInfo.IME_FLAG_NO_PERSONALIZED_LEARNING or
                (if (secret) EditorInfo.IME_ACTION_DONE else EditorInfo.IME_ACTION_NEXT)
            if (Build.VERSION.SDK_INT >= 26) {
                setAutofillHints(if (secret) View.AUTOFILL_HINT_PASSWORD else View.AUTOFILL_HINT_USERNAME)
            }
            typeface = Typeface.DEFAULT
            gravity = Gravity.START or Gravity.CENTER_VERTICAL
            includeFontPadding = false
            setTextColor(board.ink)
            setHintTextColor(0xff597697.toInt())
        }
        outline(field)
        board.place(field, 687, y, 470, 87, 29, 94, if (secret) 87 else 26)
        board.art(if (secret) R.drawable.room_lock else R.drawable.room_person, 705, y + 21, 44, 44)
        board.place(View(board.context).apply { setBackgroundColor(0xffc6d8ed.toInt()) },
            761, y + 22, 2, 43)
        return field
    }

    private fun outline(field: EditText) {
        val edge = when {
            field === errorField -> 0xffdd6444.toInt()
            field.hasFocus() -> 0xff2085e6.toInt()
            else -> 0xffa0c9ea.toInt()
        }
        field.background = board.shape(Color.WHITE, edge)
    }

    private fun displayPassword(show: Boolean) {
        if (revealed == show) return
        revealed = show
        val cursor = password.selectionStart
        password.transformationMethod = if (show) null else PasswordTransformationMethod.getInstance()
        password.setSelection(cursor.coerceIn(0, password.length()))
        eye.setImageResource(if (show) R.drawable.room_visible else R.drawable.room_hidden)
        toggle.contentDescription = if (show) "隐藏密码" else "显示密码"
    }

    fun conceal() = displayPassword(false)

    private fun clearError() {
        val old = errorField
        errorField = null
        old?.let { outline(it) }
        note.text = ""
    }

    fun error(message: String, reason: String? = null) {
        clearError()
        errorField = when (reason) {
            "INVALID_USERNAME", "USERNAME_TAKEN" -> username
            "INVALID_PASSWORD" -> password
            else -> null
        }
        errorField?.let { outline(it) }
        note.text = message
    }

    fun loading(busy: Boolean) {
        pending = busy
        if (busy) { conceal(); clearError() }
        listOf(username, password, submit, toggle, switch).forEach { it.isEnabled = !busy }
        submit.text = if (busy) (if (create) "正在创建…" else "正在登录…") else submitLabel
        submit.alpha = if (busy) .78f else 1f
    }

    private fun validate() {
        if (pending) return
        val input = board.context.getSystemService(android.content.Context.INPUT_METHOD_SERVICE)
            as InputMethodManager
        input.hideSoftInputFromWindow(board.windowToken, 0)
        val user = username.text.toString().trim()
        val secret = password.text.toString()
        when {
            user.isEmpty() -> error("请输入用户名", "INVALID_USERNAME")
            user.codePointCount(0, user.length) !in 3..20 ->
                error("用户名长度应为 3～20 位", "INVALID_USERNAME")
            !user.matches(Regex("""[\p{script=Han}a-zA-Z0-9_]+""")) ->
                error("用户名可用汉字、字母、数字或下划线", "INVALID_USERNAME")
            secret.isEmpty() -> error("请输入密码", "INVALID_PASSWORD")
            secret.isBlank() -> error("密码不能全是空格", "INVALID_PASSWORD")
            secret.codePointCount(0, secret.length) !in 8..128 ->
                error("密码长度应为 8～128 位", "INVALID_PASSWORD")
            else -> authenticate(user, secret)
        }
    }
}
