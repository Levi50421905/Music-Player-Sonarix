# Render art.html (lewat Edge headless) jadi .bmp dan .ico untuk installer NSIS dan MSI.
$ErrorActionPreference='Stop'
Add-Type -A System.Drawing
$out=Split-Path $PSScriptRoot
$edge=@("${env:ProgramFiles(x86)}\Microsoft\Edge\Application\msedge.exe","$env:ProgramFiles\Microsoft\Edge\Application\msedge.exe")|?{Test-Path $_}|select -First 1
$tmp=Join-Path $env:TEMP "sonarix-art"; New-Item -ItemType Directory -Force $tmp|Out-Null
$page=([Uri](Join-Path $PSScriptRoot 'art.html')).AbsoluteUri
function Shot($q,$w,$h,$name){
  $png=Join-Path $tmp "$name.png"; if(Test-Path $png){Remove-Item $png}
  Start-Process $edge -Wait -ArgumentList '--headless','--disable-gpu','--hide-scrollbars','--allow-file-access-from-files','--force-device-scale-factor=1','--default-background-color=00000000','--virtual-time-budget=3000',"--user-data-dir=`"$tmp\profile`"","--window-size=$w,$h","--screenshot=`"$png`"","`"$page`?$q`""
  $b=New-Object Drawing.Bitmap $png; $c=New-Object Drawing.Bitmap $b; $b.Dispose(); $c
}
function Crop($src,$x,$y,$w,$h,$fmt){ $src.Clone((New-Object Drawing.Rectangle $x,$y,$w,$h),$fmt) }
foreach($p in 100,125,150,200){
  $w=[int](240*$p/100);$h=[int](420*$p/100)
  $s=Shot "m=side&s=$($p/100)" ($w+400) ($h+200) "side$p"
  (Crop $s 0 0 $w $h 'Format24bppRgb').Save("$out\side-$p.bmp",'Bmp')
}
$m=Shot 'm=msi' 900 600 'msi'
(Crop $m 0 0 493 312 'Format24bppRgb').Save("$out\msi-dialog.bmp",'Bmp')
(Crop $m 0 320 493 58 'Format24bppRgb').Save("$out\msi-banner.bmp",'Bmp')
$sheet=Shot 'm=icons' 900 700 'icons'
foreach($k in @(@('install.ico',0),@('uninstall.ico',256))){
  $x=0;$imgs=@()
  foreach($s in 16,20,24,32,40,48,64,128,256){
    $ms=New-Object IO.MemoryStream; $c=Crop $sheet $x $k[1] $s $s 'Format32bppArgb'
    if($s -eq 256){$c.Save($ms,'Png')}else{ # DIB 32-bit: dibaca semua versi Windows dan makensis
      $bw=New-Object IO.BinaryWriter $ms
      $mask=[int]([Math]::Ceiling($s/32)*4)*$s
      foreach($v in 40,$s,(2*$s)){$bw.Write([int]$v)}; $bw.Write([int16]1);$bw.Write([int16]32)
      foreach($v in 0,($s*$s*4+$mask),0,0,0,0){$bw.Write([int]$v)}
      for($r=$s-1;$r -ge 0;$r--){for($q=0;$q -lt $s;$q++){$bw.Write($c.GetPixel($q,$r).ToArgb())}}
      $bw.Write((New-Object byte[] $mask)); $bw.Flush()
    }
    $imgs+=,@($s,$ms.ToArray()); $x+=$s
  }
  $fs=[IO.File]::Create("$out\$($k[0])");$w=New-Object IO.BinaryWriter $fs
  $w.Write([int16]0);$w.Write([int16]1);$w.Write([int16]$imgs.Count);$off=6+16*$imgs.Count
  foreach($i in $imgs){$d=$i[0]%256;$w.Write([byte]$d);$w.Write([byte]$d);$w.Write([int16]0);$w.Write([int16]1);$w.Write([int16]32);$w.Write([int]$i[1].Length);$w.Write([int]$off);$off+=$i[1].Length}
  foreach($i in $imgs){$w.Write([byte[]]$i[1])}; $w.Close()
}
# Lembar kontak untuk dicek mata
$b=New-Object Drawing.Bitmap 1120,860;$g=[Drawing.Graphics]::FromImage($b);$g.Clear([Drawing.Color]::FromArgb(200,200,205))
$g.DrawImageUnscaled([Drawing.Image]::FromFile("$out\side-200.bmp"),0,0)
$g.DrawImageUnscaled([Drawing.Image]::FromFile("$out\msi-dialog.bmp"),500,10)
$g.DrawImageUnscaled([Drawing.Image]::FromFile("$out\msi-banner.bmp"),500,330)
$g.DrawImage($sheet,500,400,(New-Object Drawing.Rectangle 0,0,620,512),'Pixel')
$b.Save("$tmp\contact.png");"$tmp\contact.png"
