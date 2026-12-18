# Construit les images sur master1 et les pousse dans son registre (192.168.253.11:5000) :
# Docker n'est pas nécessaire sous Windows. Seul le code commité est envoyé (git archive).
#
#   .\billetterie\scripts\construire-images.ps1               # tag 0.1.0
#   .\billetterie\scripts\construire-images.ps1 -Tag 0.2.0
#
# Ensuite : terraform -chdir=billetterie/terraform/<app> apply -var image=192.168.253.11:5000/billetterie/<app>:<tag>

param([string]$Tag = "0.1.0")

$ErrorActionPreference = "Stop"
$root = Split-Path (Split-Path $PSScriptRoot -Parent) -Parent   # racine du dépôt, où est le Vagrantfile
$archive = Join-Path $env:TEMP "billetterie-src.tar.gz"

Push-Location $root
try {
    git archive --format=tar.gz -o $archive HEAD billetterie
    if ($LASTEXITCODE -ne 0) { throw "git archive a échoué." }

    vagrant upload $archive /tmp/billetterie-src.tar.gz master1
    if ($LASTEXITCODE -ne 0) { throw "Envoi des sources sur master1 impossible." }

    $build = "rm -rf ~/billetterie-src && mkdir ~/billetterie-src && tar -xzf /tmp/billetterie-src.tar.gz -C ~/billetterie-src " +
             "&& rm /tmp/billetterie-src.tar.gz && cd ~/billetterie-src/billetterie " +
             "&& tr -d '\r' < scripts/construire-images.sh | bash -s -- $Tag"
    vagrant ssh master1 -c $build
    if ($LASTEXITCODE -ne 0) { throw "La construction des images a échoué (voir ci-dessus)." }
} finally {
    Pop-Location
    Remove-Item $archive -ErrorAction SilentlyContinue
}

Write-Host "`nImages poussées : 192.168.253.11:5000/billetterie/{catalog-service,booking-service,payment-service,notification-service,ticket-function,api-gateway,web,supervision}:$Tag" -ForegroundColor Green
