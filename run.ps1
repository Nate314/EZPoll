# Starts this project through the shared launcher, the git submodule in ./compose-launcher
# (https://github.com/Nate314/compose-launcher). The ports and printed URLs are in run.conf.
# No param() block on purpose: $args keeps compose flags such as -d intact.
#   .\run.ps1 -LocalSignIn   a copy that takes any username and password, for this computer only
$ErrorActionPreference = 'Stop'
Set-Location $PSScriptRoot
if (-not (Test-Path compose-launcher/run.ps1)) {
    git submodule update --init compose-launcher
    if ($LASTEXITCODE -ne 0) {
        [Console]::Error.WriteLine('run.ps1: could not fetch the compose-launcher submodule. This needs a git clone of the project (not a zip download) and network access.')
        exit 1
    }
}
$launcherArgs = @($args | Where-Object { $_ -ne '-LocalSignIn' })
$before = $env:LOCAL_SIGN_IN
try {
    if ($launcherArgs.Count -lt $args.Count) { $env:LOCAL_SIGN_IN = '1' }
    & ./compose-launcher/run.ps1 @launcherArgs
} finally {
    $env:LOCAL_SIGN_IN = $before # which would otherwise stay in this window
}
exit $LASTEXITCODE
