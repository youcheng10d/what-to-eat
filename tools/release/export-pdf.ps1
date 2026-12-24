# 导出技术文档 PDF（Word COM）：powershell -File tools/release/export-pdf.ps1 <docx> <pdf>
param(
  [Parameter(Mandatory = $true)][string]$In,
  [Parameter(Mandatory = $true)][string]$Out
)
$ErrorActionPreference = 'Stop'
$inPath = (Resolve-Path $In).Path
$outPath = [System.IO.Path]::GetFullPath($Out)
$word = New-Object -ComObject Word.Application
$word.Visible = $false
$word.DisplayAlerts = 0
try {
  $doc = $word.Documents.Open($inPath, $false, $true)
  $pages = $doc.ComputeStatistics(2)
  $doc.ExportAsFixedFormat($outPath, 17)
  $doc.Close($false)
  Write-Output ("PDF saved: " + $outPath + " (pages=" + $pages + ")")
} finally {
  $word.Quit()
  [System.Runtime.InteropServices.Marshal]::ReleaseComObject($word) | Out-Null
}
& py (Join-Path $PSScriptRoot 'set-pdf-meta.py') $inPath $outPath
if ($LASTEXITCODE -ne 0) { throw 'set-pdf-meta.py failed' }
