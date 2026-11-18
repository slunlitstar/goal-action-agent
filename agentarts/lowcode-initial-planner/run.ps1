# Resolves an existing Python; never installs software or changes system settings.
$ErrorActionPreference = 'Stop'
$candidatePaths = @()
if ($env:LOWCODE_PYTHON) { $candidatePaths += $env:LOWCODE_PYTHON }
$pythonCommand = Get-Command python.exe -ErrorAction SilentlyContinue
if ($pythonCommand -and $pythonCommand.Source -notmatch '\\Microsoft\\WindowsApps\\python.exe$') {
    $candidatePaths += $pythonCommand.Source
}
$bundledPythonPattern = Join-Path $env:ProgramFiles 'WindowsApps\OpenAI.CodexPrimaryRuntime.*\dependencies\python\python.exe'
$candidatePaths += @(Get-ChildItem -Path $bundledPythonPattern -ErrorAction SilentlyContinue | Select-Object -ExpandProperty FullName)
# WindowsApps package roots may deny wildcard enumeration even when files are readable.
# Discover an already exposed bundled Node path and resolve its sibling Python.
$wherePath = Join-Path $env:SystemRoot 'System32\where.exe'
$nodeCommandPaths = @(& $wherePath node.exe 2>$null)
foreach ($nodeCommandPath in $nodeCommandPaths) {
    if ($nodeCommandPath -match '\\dependencies\\node\\bin\\node.exe$') {
        $dependenciesPath = Split-Path (Split-Path (Split-Path $nodeCommandPath -Parent) -Parent) -Parent
        $candidatePaths += Join-Path $dependenciesPath 'python\python.exe'
    }
}
$pythonPath = $candidatePaths | Where-Object { Test-Path -LiteralPath $_ -PathType Leaf } | Select-Object -First 1
if (-not $pythonPath) { throw '未找到已有Python。请安装Python 3.10+，或将LOWCODE_PYTHON指向已安装的python.exe。' }
$entryPath = Join-Path $PSScriptRoot 'invoke_lowcode.py'
& $pythonPath $entryPath @args
exit $LASTEXITCODE
