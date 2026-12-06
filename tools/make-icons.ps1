# Generate diary app icons (512/192/180)
Add-Type -AssemblyName System.Drawing

function New-Icon([int]$size, [string]$path, [bool]$maskablePadding) {
    $bmp = New-Object System.Drawing.Bitmap($size, $size)
    $g = [System.Drawing.Graphics]::FromImage($bmp)
    $g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::AntiAlias

    # background: cream -> peach vertical gradient
    $rect = New-Object System.Drawing.Rectangle(0, 0, $size, $size)
    $bg1 = [System.Drawing.Color]::FromArgb(255, 255, 245, 230)
    $bg2 = [System.Drawing.Color]::FromArgb(255, 255, 214, 189)
    $brush = New-Object System.Drawing.Drawing2D.LinearGradientBrush($rect, $bg1, $bg2, 90)
    $g.FillRectangle($brush, $rect)

    # rounded rectangle path
    $script:rectFn = $null
    function RoundRect([single]$x, [single]$y, [single]$w, [single]$h, [single]$r) {
        $p = New-Object System.Drawing.Drawing2D.GraphicsPath
        $d = $r * 2
        $p.AddArc($x, $y, $d, $d, 180, 90)
        $p.AddArc($x + $w - $d, $y, $d, $d, 270, 90)
        $p.AddArc($x + $w - $d, $y + $h - $d, $d, $d, 0, 90)
        $p.AddArc($x, $y + $h - $d, $d, $d, 90, 90)
        $p.CloseFigure()
        return $p
    }

    # soft shadow behind the card
    $pad = if ($maskablePadding) { 0.30 } else { 0.22 }
    $cardX = $size * $pad
    $cardY = $size * $pad
    $cardW = $size * (1 - 2 * $pad)
    $cardH = $size * (1 - 2 * $pad)
    $cardR = $size * 0.09
    $shadowBrush = New-Object System.Drawing.SolidBrush([System.Drawing.Color]::FromArgb(28, 90, 60, 40))
    $g.FillPath($shadowBrush, (RoundRect ($cardX + $size*0.004) ($cardY + $size*0.006) $cardW $cardH $cardR))

    # white card
    $cardPath = RoundRect $cardX $cardY $cardW $cardH $cardR
    $g.FillPath([System.Drawing.Brushes]::White, $cardPath)

    # text lines
    $lineBrush = New-Object System.Drawing.SolidBrush([System.Drawing.Color]::FromArgb(255, 122, 110, 96))
    $lineH = $size * 0.030
    $lx = $cardX + $cardW * 0.13
    $lys = @(0.34, 0.48, 0.62)
    for ($i = 0; $i -lt $lys.Count; $i++) {
        $ly = $lys[$i]
        $lp = RoundRect $lx ($cardY + $cardH * $ly) ($cardW * (0.60 - 0.13 * $i)) $lineH ($lineH / 2)
        $g.FillPath($lineBrush, $lp)
    }

    # orange star
    $cx = $cardX + $cardW * 0.80
    $cy = $cardY + $cardH * 0.225
    $r1 = $size * 0.075
    $r2 = $r1 * 0.42
    $pts = New-Object 'System.Drawing.PointF[]' (10)
    for ($i = 0; $i -lt 10; $i++) {
        $ang = [Math]::PI / 5 * $i - [Math]::PI / 2
        $rr = if ($i % 2 -eq 0) { $r1 } else { $r2 }
        $pts[$i] = New-Object System.Drawing.PointF(
            [single]($cx + $rr * [Math]::Cos($ang)),
            [single]($cy + $rr * [Math]::Sin($ang)))
    }
    $starBrush = New-Object System.Drawing.SolidBrush([System.Drawing.Color]::FromArgb(255, 255, 158, 20))
    $g.FillPolygon($starBrush, $pts)

    $g.Dispose()
    $bmp.Save($path, [System.Drawing.Imaging.ImageFormat]::Png)
    $bmp.Dispose()
    Write-Host "OK $path"
}

$root = $PSScriptRoot
New-Icon 512 (Join-Path $root 'icon-512.png') $false
New-Icon 192 (Join-Path $root 'icon-192.png') $false
New-Icon 180 (Join-Path $root 'icon-180.png') $false
Write-Host 'Done.'
