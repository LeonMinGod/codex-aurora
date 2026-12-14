# Retarget only an existing shortcut to a version of this exact local build.
$ErrorActionPreference = 'Stop'
$project = Split-Path -Parent $PSScriptRoot
$version = (Get-Content -LiteralPath (Join-Path $project 'package.json') -Encoding UTF8 -Raw | ConvertFrom-Json).version
if ($version -notmatch '^\d+\.\d+\.\d+$') { throw 'Invalid package version.' }
$dist = (Resolve-Path -LiteralPath (Join-Path $project 'dist')).Path
$folder = Join-Path $dist ('v' + $version)
$exe = Join-Path $folder 'Codex Aurora.exe'
if ((Get-Item -LiteralPath $exe).VersionInfo.FileVersion -ne ($version + '.0')) { throw 'Build version mismatch.' }
$desktop = [Environment]::GetFolderPath('Desktop')
$link = Join-Path $desktop 'Codex Aurora.exe.lnk'
$shell = New-Object -ComObject WScript.Shell
$known = '^' + [Regex]::Escape($dist) + '\\v\d+\.\d+\.\d+\\Codex Aurora\.exe$'
$duplicates = @(Get-ChildItem -LiteralPath $desktop -Filter 'Codex Aurora*.lnk' -File | Where-Object {
    if ($_.Name -notmatch '^Codex Aurora(?:\.exe)?(?: \(\d+\))?\.lnk$' -or $_.FullName -eq $link) { return $false }
    $candidate = $shell.CreateShortcut($_.FullName)
    !$candidate.Arguments -and $candidate.TargetPath -match $known
})
if (!(Test-Path -LiteralPath $link)) {
    if (!$duplicates.Count) { Write-Output 'No existing desktop shortcut.'; return }
    Copy-Item -LiteralPath $duplicates[0].FullName -Destination $link
}
$shortcut = $shell.CreateShortcut($link)
$previous = [IO.Path]::GetFullPath($shortcut.TargetPath)
if ($shortcut.Arguments -or $previous -notmatch $known) {
    throw 'Unrecognized shortcut. No changes made.'
}
$backup = Join-Path $dist ('shortcut-before-v' + $version + '.lnk')
if ($previous -ne $exe -and !(Test-Path -LiteralPath $backup)) { Copy-Item -LiteralPath $link -Destination $backup }
$shortcut.TargetPath = $exe
$shortcut.WorkingDirectory = $folder
$shortcut.IconLocation = $exe + ',0'
$shortcut.Save()
$verify = $shell.CreateShortcut($link)
if ($verify.TargetPath -ne $exe -or $verify.WorkingDirectory -ne $folder) { throw 'Shortcut verification failed.' }
foreach ($copy in $duplicates) {
    $destination = Join-Path $dist ('shortcut-' + [Guid]::NewGuid().ToString('N') + '.lnk')
    Move-Item -LiteralPath $copy.FullName -Destination $destination
}
Write-Output ('Desktop shortcut verified for v' + $version)
