$ErrorActionPreference = 'Stop'
$envFile = '.env.feasibility'
if (-not (Test-Path -LiteralPath $envFile)) {
    $mongoPassword = [Convert]::ToHexString([System.Security.Cryptography.RandomNumberGenerator]::GetBytes(24))
    $appPassword = [Convert]::ToHexString([System.Security.Cryptography.RandomNumberGenerator]::GetBytes(24))
    @("CRM_MONGO_PASSWORD=$mongoPassword", "CRM_APP_PASSWORD=$appPassword") | Set-Content -LiteralPath $envFile
}
$env:CRM_APP_PASSWORD = ((Get-Content -LiteralPath $envFile | Where-Object { $_ -like 'CRM_APP_PASSWORD=*' }) -split '=', 2)[1]
if (-not $env:CRM_APP_PASSWORD) { throw 'CRM_APP_PASSWORD missing from the local environment file.' }
docker compose --env-file $envFile -f infra/compose.feasibility.yml up -d
if ($LASTEXITCODE -ne 0) { throw 'Docker startup failed.' }
docker exec --env CRM_APP_PASSWORD crm-feasibility-mongo-1 bash -ec 'export CRM_MONGO_HOST=localhost:27017 CRM_REPLICA_HOST=localhost:27017 CRM_MONGO_PASSWORD="$MONGO_INITDB_ROOT_PASSWORD"; until mongosh --quiet -u "$MONGO_INITDB_ROOT_USERNAME" -p "$MONGO_INITDB_ROOT_PASSWORD" --authenticationDatabase admin --eval "db.adminCommand({ping:1})" >/dev/null 2>&1; do sleep 2; done; mongosh --quiet -u "$MONGO_INITDB_ROOT_USERNAME" -p "$MONGO_INITDB_ROOT_PASSWORD" --authenticationDatabase admin --eval "try { rs.status() } catch(e) { rs.initiate({_id:\"crmrs\",members:[{_id:0,host:\"localhost:27017\"}]}) }" >/dev/null; until mongosh --quiet -u "$MONGO_INITDB_ROOT_USERNAME" -p "$MONGO_INITDB_ROOT_PASSWORD" --authenticationDatabase admin --eval "if (!db.hello().isWritablePrimary) quit(1)" >/dev/null 2>&1; do sleep 2; done; mongosh --quiet -u "$MONGO_INITDB_ROOT_USERNAME" -p "$MONGO_INITDB_ROOT_PASSWORD" --authenticationDatabase admin --eval "const app=db.getSiblingDB(\"crm_app\"); if(!app.getUser(\"crm_app\")) app.createUser({user:\"crm_app\",pwd:process.env.CRM_APP_PASSWORD,roles:[{role:\"readWrite\",db:\"crm_app\"}]});"'
if ($LASTEXITCODE -ne 0) { throw 'Replica set or application user initialization failed.' }
Write-Output 'Isolated local MongoDB and Redis are ready.'
