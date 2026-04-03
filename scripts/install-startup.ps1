$ErrorActionPreference = "Stop"

$taskName = "LLMRAG-Twitter-KOL-Crawler"
$projectDir = (Resolve-Path (Join-Path $PSScriptRoot "..")).Path
$crawlerPath = Join-Path $projectDir "crawler.js"
$nodeCmd = (Get-Command node -ErrorAction Stop).Source
$description = "Fetch AI KOL tweets and store them under D:\LLMRAG for RAG."

function New-StartupShortcut {
  param(
    [string]$ProjectDir,
    [string]$CrawlerPath
  )

  $startupDir = [Environment]::GetFolderPath("Startup")
  $shortcutPath = Join-Path $startupDir "LLMRAG-Twitter-KOL-Crawler.lnk"
  $shell = New-Object -ComObject WScript.Shell
  $shortcut = $shell.CreateShortcut($shortcutPath)
  $shortcut.TargetPath = "powershell.exe"
  $shortcut.Arguments = "-NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -Command `"Set-Location -LiteralPath '$ProjectDir'; node '$CrawlerPath'`""
  $shortcut.WorkingDirectory = $ProjectDir
  $shortcut.IconLocation = "$nodeCmd,0"
  $shortcut.Description = $description
  $shortcut.Save()
  return $shortcutPath
}

$arg = "`"$crawlerPath`""
$action = New-ScheduledTaskAction -Execute $nodeCmd -Argument $arg -WorkingDirectory $projectDir
$startupTrigger = New-ScheduledTaskTrigger -AtStartup
$logonTrigger = New-ScheduledTaskTrigger -AtLogOn
$settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -StartWhenAvailable

try {
  $systemPrincipal = New-ScheduledTaskPrincipal -UserId "SYSTEM" -LogonType ServiceAccount -RunLevel Highest
  Register-ScheduledTask `
    -TaskName $taskName `
    -Action $action `
    -Trigger @($startupTrigger, $logonTrigger) `
    -Settings $settings `
    -Principal $systemPrincipal `
    -Description $description `
    -Force | Out-Null
  Write-Output "startup task installed (SYSTEM, AtStartup+AtLogOn): $taskName"
  exit 0
} catch {
}

try {
  Register-ScheduledTask `
    -TaskName $taskName `
    -Action $action `
    -Trigger $logonTrigger `
    -Settings $settings `
    -Description $description `
    -Force | Out-Null
  Write-Output "startup task installed fallback (CurrentUser, AtLogOn): $taskName"
  exit 0
} catch {
}

$shortcutPath = New-StartupShortcut -ProjectDir $projectDir -CrawlerPath $crawlerPath
Write-Output "startup shortcut installed fallback: $shortcutPath"
