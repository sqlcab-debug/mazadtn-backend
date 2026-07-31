<#
.SYNOPSIS
  Sprint 1.2 - Prepare a CANDIDATE backend task definition by cloning the active
  PROD task def and changing ONLY the image. NEVER deploys (no update-service).

.DESCRIPTION
  Safe, traceable release path:
    - AWS guards (expected account/region/cluster/service).
    - Git release commit (SHA) capture - refuses a dirty tree unless DryRun.
    - SAFE CLONE of the active PROD task def: strip read-only fields, swap image
      only, ALL other fields (incl. 'command' = 17KB runtime patch) preserved.
    - Diff gate: if anything other than the image changes -> STOP.
    - Registers the CANDIDATE revision only with -Register AND -Execute.
    - NEVER runs 'aws ecs update-service'.

.PARAMETER CandidateImage
  Full candidate ECR image URI (non-prod tag).
.PARAMETER Register
  Allow registering the candidate task def (new revision; service NOT changed).
.PARAMETER Execute
  Leave DryRun. Without -Execute, no AWS mutation occurs.
#>
[CmdletBinding()]
param(
  [string]$CandidateImage,
  [switch]$Register,
  [switch]$Execute,
  [string]$ExpectedAccount = "814383264208",
  [string]$Region          = "eu-west-3",
  [string]$Cluster         = "mazadtn-prod-cluster",
  [string]$Service         = "mazadtn-prod-backend",
  [string]$ReleaseBranch   = "sprint-1.2-seo-release",
  [string]$OutDir          = "docs/deployment/candidate"
)

$ErrorActionPreference = "Stop"
function Fail($m){ Write-Host "STOP: $m" -ForegroundColor Red; exit 1 }
function Ok($m){ Write-Host "OK  : $m" -ForegroundColor Green }
function Info($m){ Write-Host "--- $m" -ForegroundColor Cyan }

$mode = if ($Execute) { "EXECUTE" } else { "DRYRUN" }
Info "Mode = $mode | Register = $($Register.IsPresent)"

# ---- GATE: AWS account / region ----
$ident = aws sts get-caller-identity --output json | ConvertFrom-Json
if ($ident.Account -ne $ExpectedAccount) { Fail "Unexpected AWS account ($($ident.Account) != $ExpectedAccount)" }
Ok "AWS account $($ident.Account), region $Region, cluster $Cluster, service $Service"

# ---- GATE: Git ----
$branch = (git branch --show-current) 2>$null
$sha    = (git rev-parse HEAD) 2>$null
$dirty  = (git status --porcelain) 2>$null
if (-not $sha) { Fail "Cannot read Git HEAD" }
if ($branch -ne $ReleaseBranch) { Write-Host "WARNING: current branch '$branch' != '$ReleaseBranch'" -ForegroundColor Yellow }
if ($dirty) {
  if ($Execute) { Fail "Working tree DIRTY - a release build must start from a clean tree" }
  else { Write-Host "WARNING (DryRun): working tree dirty" -ForegroundColor Yellow }
}
$shortSha = $sha.Substring(0,7)
Ok "Release commit = $sha (branch=$branch)"

if (-not $CandidateImage) {
  $CandidateImage = "$ExpectedAccount.dkr.ecr.$Region.amazonaws.com/mazadtn/prod/backend:seo-sprint1.2-$shortSha"
  Info "CandidateImage defaulted = $CandidateImage"
}

# ---- Fetch active PROD task def ----
$activeTdArn = (aws ecs describe-services --cluster $Cluster --services $Service --region $Region --query 'services[0].taskDefinition' --output text)
if (-not $activeTdArn) { Fail "Active task def not found for $Service" }
Ok "Active PROD task def = $activeTdArn"
$prod = (aws ecs describe-task-definition --task-definition $activeTdArn --region $Region --output json | ConvertFrom-Json).taskDefinition

$prodImage  = $prod.containerDefinitions[0].image
$prodCmdLen = (($prod.containerDefinitions[0].command) -join "").Length
Info "PROD image = $prodImage"
Info "PROD 'command' (runtime patch) length = $prodCmdLen chars"

# ---- SAFE CLONE: keep only registrable fields ----
$keep = @('family','taskRoleArn','executionRoleArn','networkMode','containerDefinitions',
          'volumes','placementConstraints','requiresCompatibilities','cpu','memory',
          'runtimePlatform','ephemeralStorage','proxyConfiguration','pidMode','ipcMode',
          'inferenceAccelerators')
$clone = [ordered]@{}
foreach ($k in $keep) { if ($null -ne $prod.$k) { $clone[$k] = $prod.$k } }

$origJson = ($clone | ConvertTo-Json -Depth 40)
$cand = $origJson | ConvertFrom-Json
$cand.containerDefinitions[0].image = $CandidateImage
$candJson = ($cand | ConvertTo-Json -Depth 40)

# ---- Diff gate: only image may change ----
$candCmdLen = (($cand.containerDefinitions[0].command) -join "").Length
if ($candCmdLen -ne $prodCmdLen) { Fail "Runtime patch ALTERED (command $candCmdLen != $prodCmdLen)" }
Ok "Runtime patch PRESERVED ($candCmdLen chars, identical)"

$origNoImg = $origJson.Replace($prodImage, "<IMAGE>")
$candNoImg = $candJson.Replace($CandidateImage, "<IMAGE>")
if ($origNoImg -ne $candNoImg) { Fail "UNEXPECTED DIFF: something other than the image changed - abort" }
Ok "DIFF = IMAGE ONLY (command/env/secrets/logConfiguration/healthCheck/roles all identical)"

# ---- Output ----
if (-not (Test-Path $OutDir)) { New-Item -ItemType Directory -Force -Path $OutDir | Out-Null }
$candFile = Join-Path $OutDir "candidate-taskdef-$shortSha.json"
$candJson | Out-File -FilePath $candFile -Encoding utf8
Ok "Candidate task def written: $candFile"

# ---- Register (optional; never update-service) ----
if ($Register -and $Execute) {
  Info "Registering candidate task def (service NOT changed)..."
  $res = aws ecs register-task-definition --cli-input-json ("file://" + $candFile) --region $Region --output json | ConvertFrom-Json
  Ok "Candidate revision registered: $($res.taskDefinition.taskDefinitionArn)"
  Write-Host "NOTE: PROD stays on $activeTdArn. No update-service performed." -ForegroundColor Yellow
} else {
  Info "DryRun/register-off: no AWS mutation. To register: -Register -Execute."
}
Write-Host ""
Write-Host "SOURCE_COMMIT=$sha"
Write-Host "CANDIDATE_IMAGE=$CandidateImage"
Write-Host "ACTIVE_TASKDEF=$activeTdArn"
Write-Host "RESULT=OK (image-only, runtime patch preserved, service unchanged)"
