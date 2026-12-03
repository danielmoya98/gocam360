<#
  gocam360 · Imprime una imagen a página completa (sin márgenes) en una
  impresora de Windows, p. ej. DNP DS-RX1 / Fuji ASK-300 con papel 4x6 (10x15).

  La imagen se escala para CUBRIR la página (recorte mínimo centrado) y se
  gira sola si la orientación de la foto no coincide con la del papel.

  Uso:
    powershell -NoProfile -ExecutionPolicy Bypass -File print-image.ps1 `
      -ImagePath foto.jpg -PrinterName "DP-DS620" -Copies 1
  Prueba sin impresora física:
    ... -PrinterName "Microsoft Print to PDF" -PrintToFile C:\temp\prueba.pdf
#>
param(
  [Parameter(Mandatory = $true)][string]$ImagePath,
  [Parameter(Mandatory = $true)][string]$PrinterName,
  [int]$Copies = 1,
  [string]$PaperName = '',
  [string]$PrintToFile = ''
)

$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Drawing

$image = [System.Drawing.Image]::FromFile((Resolve-Path $ImagePath))
try {
  $doc = New-Object System.Drawing.Printing.PrintDocument
  $doc.DocumentName = 'gocam360 ' + [System.IO.Path]::GetFileName($ImagePath)
  $doc.PrinterSettings.PrinterName = $PrinterName
  if (-not $doc.PrinterSettings.IsValid) { throw "Impresora no encontrada: $PrinterName" }

  $doc.PrinterSettings.Copies = [Math]::Max(1, [Math]::Min($Copies, 10))
  if ($PrintToFile) {
    $doc.PrinterSettings.PrintToFile = $true
    $doc.PrinterSettings.PrintFileName = $PrintToFile
  }

  if ($PaperName) {
    $paper = $doc.PrinterSettings.PaperSizes | Where-Object { $_.PaperName -like "*$PaperName*" } | Select-Object -First 1
    if ($paper) { $doc.DefaultPageSettings.PaperSize = $paper }
  }

  # Orientación del papel según la foto
  $doc.DefaultPageSettings.Landscape = ($image.Width -gt $image.Height)
  $doc.DefaultPageSettings.Margins = New-Object System.Drawing.Printing.Margins(0, 0, 0, 0)
  $doc.OriginAtMargins = $false

  $doc.add_PrintPage({
    param($sender, $e)
    $e.Graphics.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
    $e.Graphics.PixelOffsetMode = [System.Drawing.Drawing2D.PixelOffsetMode]::HighQuality
    # Coordenadas absolutas de la hoja (ignora el área no imprimible del driver)
    $e.Graphics.TranslateTransform(-$e.PageSettings.HardMarginX, -$e.PageSettings.HardMarginY)
    $page = $e.PageBounds
    $scale = [Math]::Max($page.Width / $image.Width, $page.Height / $image.Height)
    $w = $image.Width * $scale
    $h = $image.Height * $scale
    $x = ($page.Width - $w) / 2
    $y = ($page.Height - $h) / 2
    $e.Graphics.DrawImage($image, [float]$x, [float]$y, [float]$w, [float]$h)
    $e.HasMorePages = $false
  })

  $doc.Print()
  Write-Output "OK $PrinterName copies=$($doc.PrinterSettings.Copies) landscape=$($doc.DefaultPageSettings.Landscape)"
}
finally {
  $image.Dispose()
}
