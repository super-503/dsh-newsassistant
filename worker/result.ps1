$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
[Windows.Forms.Application]::EnableVisualStyles()
$data = ConvertFrom-Json -InputObject ([Console]::In.ReadToEnd())
$form = New-Object Windows.Forms.Form
$form.Text = '资讯助手  ·  Cloudflare'
$form.ClientSize = New-Object Drawing.Size(580, 318)
$form.StartPosition = 'CenterScreen'
$form.FormBorderStyle = 'FixedDialog'
$form.MaximizeBox = $false
$form.BackColor = [Drawing.Color]::White
$form.Font = New-Object Drawing.Font('Microsoft YaHei UI', 10)
$form.AutoScaleMode = 'Dpi'

function Add-ResultControl($kind, $text, $x, $y, $w, $h) {
  $control = New-Object "Windows.Forms.$kind"
  $control.SetBounds($x, $y, $w, $h)
  $control.Text = $text
  $form.Controls.Add($control)
  return $control
}

$title = Add-ResultControl Label '个人服务已部署' 24 20 520 38
$title.Font = New-Object Drawing.Font('Microsoft YaHei UI', 15, [Drawing.FontStyle]::Bold)
$null = Add-ResultControl Label 'DSH  →  资讯助手  →  采集管理  →  服务连接' 26 63 530 26
$null = Add-ResultControl Label 'Worker URL' 26 103 300 25
$url = Add-ResultControl TextBox $data.url 28 131 424 30
$url.ReadOnly = $true
$copyUrl = Add-ResultControl Button '复制地址' 462 127 92 34
$null = Add-ResultControl Label '访问密钥' 26 177 200 25
$secret = Add-ResultControl TextBox $data.token 28 206 424 30
$secret.ReadOnly = $true
$secret.UseSystemPasswordChar = $true
$copyKey = Add-ResultControl Button '复制密钥' 462 202 92 34
$reveal = Add-ResultControl CheckBox '显示密钥' 356 174 100 25
$reveal.Add_CheckedChanged({ $secret.UseSystemPasswordChar = !$reveal.Checked })
$hint = Add-ResultControl Label '请先将密钥保存到密码管理器。关闭后无法再次查看。' 26 264 530 46
$hint.ForeColor = [Drawing.Color]::FromArgb(63,84,110)
if ($data.connected) {
  $title.Text = '已自动连接资讯助手'
  $hint.Text = '可以返回 DSH 使用。请将新密钥备份到密码管理器，供换机时使用。'
}
if (!$data.token) {
  $title.Text = if ($data.upgraded) { '个人服务已升级' } else { '已找到个人服务' }
  $secret.UseSystemPasswordChar = $false
  $secret.Text = '已设置，继续使用原密钥'
  $copyKey.Enabled = $false
  $reveal.Visible = $false
  $hint.Text = '如已遗失原密钥，请查看「服务连接 → Worker 部署教程 → 手动部署」。'
  if ($data.connected) {
    $title.Text = '已自动连接资讯助手'
    $hint.Text = '本机已恢复原连接，可以返回 DSH 使用。'
  }
}
function Copy-ResultValue($text, $button) {
  try {
    [Windows.Forms.Clipboard]::SetText($text)
    $copyUrl.Text = '复制地址'
    $copyKey.Text = '复制密钥'
    $button.Text = '已复制'
  } catch {
    [Windows.Forms.MessageBox]::Show('剪贴板正忙，请重试。') | Out-Null
  }
}
$copyUrl.Add_Click({ Copy-ResultValue $data.url $copyUrl })
$copyKey.Add_Click({ Copy-ResultValue $data.token $copyKey })
$form.Add_Shown({ $form.Activate() })
$null = $form.ShowDialog()
$form.Dispose()
