# 免安装静态服务（Windows 自带 PowerShell 即可，不需要 Python / Node）
# 用途：给浏览器一个 http://localhost 安全上下文，摄像头才拿得到权限。
# 实现：TcpListener 自己讲 HTTP，不需要管理员权限、不需要 URL ACL、不装任何东西。

param([int]$Port = 8000)

$ErrorActionPreference = 'Stop'
$root = $PSScriptRoot

$mime = @{
  '.html' = 'text/html; charset=utf-8'; '.htm' = 'text/html; charset=utf-8'
  '.js' = 'text/javascript; charset=utf-8'; '.mjs' = 'text/javascript; charset=utf-8'
  '.css' = 'text/css; charset=utf-8'; '.json' = 'application/json; charset=utf-8'
  '.png' = 'image/png'; '.jpg' = 'image/jpeg'; '.jpeg' = 'image/jpeg'
  '.webp' = 'image/webp'; '.svg' = 'image/svg+xml'; '.ico' = 'image/x-icon'
  '.wasm' = 'application/wasm'
  '.tflite' = 'application/octet-stream'; '.data' = 'application/octet-stream'
  '.binarypb' = 'application/octet-stream'
  '.md' = 'text/plain; charset=utf-8'; '.txt' = 'text/plain; charset=utf-8'
}

try {
  $listener = [System.Net.Sockets.TcpListener]::new([System.Net.IPAddress]::Loopback, $Port)
  $listener.Start()
} catch {
  Write-Host ""
  Write-Host "  [!] 端口 $Port 起不来，可能已被占用。" -ForegroundColor Yellow
  Write-Host "      先关掉占用它的窗口再试。" -ForegroundColor Yellow
  Read-Host "  按回车退出"
  exit 1
}

$url = "http://localhost:$Port"
Write-Host ""
Write-Host "  影随试衣 · B线 服务已启动" -ForegroundColor Green
Write-Host "  地址: $url"
Write-Host "  根目录: $root"
Write-Host "  关闭: 按 Ctrl+C，或直接关掉这个窗口"
Write-Host ""
Start-Process $url

function Send-Bytes($stream, [string]$status, [string]$ctype, [byte[]]$body) {
  $head = "HTTP/1.1 $status`r`nContent-Type: $ctype`r`nContent-Length: $($body.Length)`r`nCache-Control: no-store`r`nConnection: close`r`n`r`n"
  $headBytes = [System.Text.Encoding]::ASCII.GetBytes($head)
  $stream.Write($headBytes, 0, $headBytes.Length)
  if ($body.Length -gt 0) { $stream.Write($body, 0, $body.Length) }
  $stream.Flush()
}

while ($true) {
  $client = $null
  try {
    $client = $listener.AcceptTcpClient()
    $stream = $client.GetStream()
    $stream.ReadTimeout = 5000

    $reader = New-Object System.IO.StreamReader($stream, [System.Text.Encoding]::ASCII, $false, 8192, $true)
    $requestLine = $reader.ReadLine()
    while ($true) {
      $line = $reader.ReadLine()
      if ($null -eq $line -or $line -eq '') { break }
    }
    if (-not $requestLine) { $client.Close(); continue }

    $parts = $requestLine.Split(' ')
    $rawPath = if ($parts.Length -ge 2) { $parts[1] } else { '/' }
    $rawPath = $rawPath.Split('?')[0]
    $decoded = [System.Uri]::UnescapeDataString($rawPath)
    if ($decoded -eq '/' -or $decoded -eq '') { $decoded = '/index.html' }

    $rel = $decoded.TrimStart('/') -replace '/', '\'
    $full = [System.IO.Path]::GetFullPath((Join-Path $root $rel))

    if (-not $full.StartsWith($root, [System.StringComparison]::OrdinalIgnoreCase) -or -not (Test-Path -LiteralPath $full -PathType Leaf)) {
      $msg = [System.Text.Encoding]::UTF8.GetBytes("404 Not Found: $decoded")
      Send-Bytes $stream '404 Not Found' 'text/plain; charset=utf-8' $msg
      Write-Host "  404  $decoded" -ForegroundColor DarkYellow
    } else {
      $ext = [System.IO.Path]::GetExtension($full).ToLower()
      $ctype = if ($mime.ContainsKey($ext)) { $mime[$ext] } else { 'application/octet-stream' }
      $bytes = [System.IO.File]::ReadAllBytes($full)
      Send-Bytes $stream '200 OK' $ctype $bytes
    }
    $stream.Close()
    $client.Close()
  } catch {
    if ($client) { try { $client.Close() } catch {} }
  }
}
