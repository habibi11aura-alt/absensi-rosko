param(
  [int]$Port = 8080
)

$Root = [System.IO.Path]::GetFullPath((Split-Path -Parent $MyInvocation.MyCommand.Path))

$MimeTypes = @{
  ".html" = "text/html; charset=utf-8"
  ".css"  = "text/css; charset=utf-8"
  ".js"   = "application/javascript; charset=utf-8"
  ".mjs"  = "application/javascript; charset=utf-8"
  ".json" = "application/json; charset=utf-8"
  ".webmanifest" = "application/manifest+json; charset=utf-8"
  ".svg"  = "image/svg+xml"
  ".png"  = "image/png"
  ".jpg"  = "image/jpeg"
  ".jpeg" = "image/jpeg"
  ".ico"  = "image/x-icon"
}

$Endpoint = New-Object System.Net.IPEndPoint([System.Net.IPAddress]::Loopback, $Port)
$Listener = New-Object System.Net.Sockets.TcpListener($Endpoint)
$Listener.Start()

Write-Host "=================================================" -ForegroundColor Green
Write-Host "  Server Lokal Absensi ROSKO berjalan!" -ForegroundColor Green
Write-Host "  Buka di browser: http://localhost:$Port" -ForegroundColor Cyan
Write-Host "  Tekan Ctrl+C untuk menghentikan server." -ForegroundColor Yellow
Write-Host "=================================================" -ForegroundColor Green

try {
  while ($true) {
    $Client = $Listener.AcceptTcpClient()
    try {
      $Stream = $Client.GetStream()
      $Stream.ReadTimeout = 3000
      $Reader = New-Object System.IO.StreamReader($Stream, [System.Text.Encoding]::ASCII, $false, 1024, $true)
      $RequestLine = $Reader.ReadLine()
      if ([string]::IsNullOrWhiteSpace($RequestLine)) {
        $Client.Close()
        continue
      }

      # Baca sisa header agar koneksi bersih
      while ($true) {
        $HeaderLine = $Reader.ReadLine()
        if ([string]::IsNullOrEmpty($HeaderLine)) { break }
      }

      $Parts = $RequestLine.Split(" ")
      $RawUrl = if ($Parts.Length -ge 2) { $Parts[1] } else { "/" }
      $UrlPath = ($RawUrl -split "\?")[0]
      $UrlPath = [System.Uri]::UnescapeDataString($UrlPath).TrimStart("/")
      if ([string]::IsNullOrWhiteSpace($UrlPath)) { $UrlPath = "index.html" }

      $Candidate = [System.IO.Path]::GetFullPath((Join-Path $Root ($UrlPath -replace "/", "\")))

      if (-not $Candidate.StartsWith($Root, [System.StringComparison]::OrdinalIgnoreCase)) {
        $Body = [System.Text.Encoding]::UTF8.GetBytes("403 Forbidden")
        $Status = "403 Forbidden"
        $ContentType = "text/plain; charset=utf-8"
      } elseif (Test-Path $Candidate -PathType Leaf) {
        $Body = [System.IO.File]::ReadAllBytes($Candidate)
        $Ext = [System.IO.Path]::GetExtension($Candidate).ToLower()
        $ContentType = $MimeTypes[$Ext]
        if (-not $ContentType) { $ContentType = "application/octet-stream" }
        $Status = "200 OK"
      } else {
        $Body = [System.Text.Encoding]::UTF8.GetBytes("404 Not Found")
        $Status = "404 Not Found"
        $ContentType = "text/plain; charset=utf-8"
      }

      $HeaderText = "HTTP/1.1 $Status`r`nContent-Type: $ContentType`r`nContent-Length: $($Body.Length)`r`nCache-Control: no-store, no-cache, must-revalidate`r`nPragma: no-cache`r`nExpires: 0`r`nConnection: close`r`n`r`n"
      $HeaderBytes = [System.Text.Encoding]::ASCII.GetBytes($HeaderText)
      $Stream.Write($HeaderBytes, 0, $HeaderBytes.Length)
      $Stream.Write($Body, 0, $Body.Length)
      $Stream.Flush()
    } catch {
      # Abaikan koneksi yang ditutup lebih awal oleh browser
    } finally {
      $Client.Close()
    }
  }
} finally {
  $Listener.Stop()
}
