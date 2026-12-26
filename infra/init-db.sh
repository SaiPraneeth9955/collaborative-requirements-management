#!/bin/sh
set -eu
until mongosh --host "$CRM_MONGO_HOST" --quiet -u crm_admin -p "$CRM_MONGO_PASSWORD" --authenticationDatabase admin --eval 'db.adminCommand({ping:1})' >/dev/null 2>&1; do sleep 2; done
mongosh --host "$CRM_MONGO_HOST" --quiet -u crm_admin -p "$CRM_MONGO_PASSWORD" --authenticationDatabase admin --eval "try { rs.status() } catch(e) { rs.initiate({_id:'crmrs',members:[{_id:0,host:'${CRM_REPLICA_HOST}'}]}) }"
until mongosh --host "$CRM_MONGO_HOST" --quiet -u crm_admin -p "$CRM_MONGO_PASSWORD" --authenticationDatabase admin --eval 'if (!db.hello().isWritablePrimary) quit(1)' >/dev/null 2>&1; do sleep 2; done
mongosh --host "$CRM_MONGO_HOST" --quiet -u crm_admin -p "$CRM_MONGO_PASSWORD" --authenticationDatabase admin --eval 'const app=db.getSiblingDB("crm_app");if(!app.getUser("crm_app")) app.createUser({user:"crm_app",pwd:process.env.CRM_APP_PASSWORD,roles:[{role:"readWrite",db:"crm_app"}]});'
