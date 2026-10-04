'use strict';
const test=require('node:test');const assert=require('node:assert/strict');
const {execute,inventory,projectLog,ROSTER,PROJECT,ENVIRONMENT,API_ID,MIGRATION,CHECKSUM,EXPECTED_COUNT,REQUIRED_MIGRATIONS,validateRequiredMigrations,LOG_FILTER}=require('./round6-schema-postdeploy-readonly.cjs');
const TARGET='a'.repeat(40),OTHER='b'.repeat(40),NOW='2026-09-30T20:00:00.000Z';
const SECRET='[REDIGIDO:segredo]',PII='logincompleto phone [REDIGIDO:telefone] card forbidden';
const SCHEMA={migrationCount:EXPECTED_COUNT,migrationHead:MIGRATION,schemaFingerprint:'sha256:0123456789abcdef'};
const id=n=>`00000000-0000-4000-8000-${String(n).padStart(12,'0')}`;
const metadata=()=>({id:PROJECT,environments:{edges:[{node:{id:ENVIRONMENT,name:'production',serviceInstances:{edges:ROSTER.map((row,index)=>({node:{serviceName:row.name,serviceId:index===0?API_ID:id(index+1),environmentId:ENVIRONMENT,source:{repo:'LuizDanielOliveira/MaWall'},latestDeployment:{id:id(index+101),status:'SUCCESS',createdAt:'2026-09-30T19:55:00.000Z',meta:{commitHash:TARGET,rootDirectory:'/restaurant-os',configFile:`/restaurant-os/deploy/railway/${row.manifest}/railway.json`}}}}))}}}]}});
const line=(message,service,timestamp='2026-09-30T19:56:00.000Z')=>JSON.stringify({timestamp,deploymentId:service.deploymentId,message:typeof message==='string'?message:JSON.stringify(message),irrelevant:PII});
const promoted=(message,service,timestamp='2026-09-30T19:56:00.614444468Z')=>JSON.stringify({timestamp,deploymentId:service.deploymentId,level:'info',message:'',...message});
const schema2=()=>({event:'onda2c_database_preflight',ready:true,phase:'strict',mode:'existing-database',findings:[],waited:false,attempts:1,timedOut:false});
const schema3=()=>({event:'onda3_schema_preflight',ready:true,mode:'existing-database',findings:[],waited:false,attempts:1,timedOut:false});
const logs=service=>[line({code:'PRODUCTION_DEPLOY_PREFLIGHT_OK',name:service.profile},service),line(schema2(),service),line(schema3(),service),line(PII,service)].join('\n');
const fixture=()=>{
  const state={metadata:metadata(),schema:{...SCHEMA},logs:new Map(),calls:[],gets:[],reports:[],version:{status:200,body:{service:'restaurant-os-api',commit:TARGET,migrationHead:MIGRATION,schemaFingerprint:SCHEMA.schemaFingerprint,featureFlags:PII}},fleet:{status:200,body:{service:'restaurant-os-api',ok:true,registryConfigured:true,registryError:null,commit:TARGET,expected:ROSTER.map(row=>row.component),members:ROSTER.map(row=>({component:row.component,role:row.role,commit:TARGET,migrationHead:MIGRATION,schemaFingerprint:SCHEMA.schemaFingerprint,startedAt:'2026-09-30T19:57:00.000Z',seenAt:'2026-09-30T19:59:40.000Z',instance:PII,details:PII})),problems:[{detail:PII}]}}};
  const services=inventory(JSON.stringify(state.metadata),TARGET);services.forEach(service=>state.logs.set(service.deploymentId,logs(service)));
  state.deps={now:()=>NOW,write:value=>state.reports.push(JSON.stringify(value)),source:async target=>{assert.equal(target,TARGET);return state.schema;},cli:async args=>{state.calls.push(args);if(args[0]==='status')return JSON.stringify(state.metadata);if(args[0]==='variable')return JSON.stringify({METRICS_TOKEN:SECRET,DATABASE_URL:PII});if(args[0]==='logs'){assert.equal(args[1],services.find(row=>row.serviceId===args.at(-1))?.deploymentId);assert.deepEqual(args.slice(2,7),['--deployment','--json','--lines','1000','--filter']);return state.logs.get(args[1]);}throw Error('forbidden CLI '+PII);},get:async(url,token)=>{assert.equal(token,SECRET);state.gets.push(url);return url.endsWith('/version')?state.version:state.fleet;}};
  return state;
};
const run=state=>execute('read-status',TARGET,state.deps);
const privateAbsent=state=>{const serialized=state.reports.join('\n');assert.ok(!serialized.includes(SECRET));assert.ok(!serialized.includes(PII));assert.ok(!serialized.includes('DATABASE_URL'));};

const localSQL=name=>require('node:fs').readFileSync('C:/Users/Luiz/Documents/GitHub/MaWall/restaurant-os/services/api/prisma/migrations/'+name+'/migration.sql','utf8');
const strictPairs=()=>REQUIRED_MIGRATIONS.map(row=>`{ name: '${row.name}', checksum: '${row.checksum}' }`).join('\n');
test('reviewed SQL bytes must match every pinned migration, including canonical CRLF handling',()=>{
  const names=REQUIRED_MIGRATIONS.map(row=>row.name);
  assert.doesNotThrow(()=>validateRequiredMigrations(names,strictPairs(),localSQL));
  assert.doesNotThrow(()=>validateRequiredMigrations(names,strictPairs(),name=>localSQL(name).replace(/\r\n?/g,'\n').replace(/\n/g,'\r\n')));
  assert.throws(()=>validateRequiredMigrations(names,strictPairs(),name=>localSQL(name)+'\n-- changed'),{code:'MIGRATION_CHECKSUM_MISMATCH'});
});
test('presence of unrelated names or hashes cannot satisfy the strict name-checksum pair',()=>{
  const names=REQUIRED_MIGRATIONS.map(row=>row.name);
  assert.throws(()=>validateRequiredMigrations(names.slice(1),strictPairs(),localSQL),{code:'REQUIRED_MIGRATION_MISSING'});
  const swapped=REQUIRED_MIGRATIONS.map((row,index)=>`{ name: '${row.name}', checksum: '${REQUIRED_MIGRATIONS[(index+1)%REQUIRED_MIGRATIONS.length].checksum}' }`).join('\n');
  assert.throws(()=>validateRequiredMigrations(names,swapped,localSQL),{code:'STRICT_SCHEMA_CONTRACT_MISSING'});
  assert.throws(()=>validateRequiredMigrations(names,strictPairs().replace(REQUIRED_MIGRATIONS[1].checksum,'0'.repeat(64)),localSQL),{code:'STRICT_SCHEMA_CONTRACT_MISSING'});
});

test('release proves every reviewed migration, never a recycled prior receipt',async()=>{
  assert.equal(MIGRATION,REQUIRED_MIGRATIONS.at(-1).name);
  for(const name of ['20261001000500_customer_password_auth','20261001002000_builder_size_pricing','20261001003000_loyalty_reward_product','20261001004000_customer_payment_profile']) assert.ok(REQUIRED_MIGRATIONS.some(row=>row.name===name));
  assert.equal(REQUIRED_MIGRATIONS.find(row=>row.name==='20260930230000_customer_verify_provider').checksum,'6d40b7a3cde83e58fbb20ae2782835603c787740e2b053aa529c71ccebb8405f');
  const state=fixture(),result=await run(state);
  assert.deepEqual(result.requiredSchemaMigrations,{migrations:REQUIRED_MIGRATIONS,confirmed:true,proof:'target-source strict migration ledger, checksums and schema requirements passed in all five processes'});
  assert.equal(Object.hasOwn(result,'requiredTableMigration'),false);
  assert.equal(result.repositorySchema.migrationDirectoryCount,EXPECTED_COUNT);
  assert.equal(result.databaseTotalMigrationCount,null);
});

test('old TABLE head is not relabeled as the current schema from source, version or fleet',async()=>{
  const oldHead='20260930100000_contexto_duravel_do_pedido_na_mesa';
  for(const target of ['source','version','fleet']){
    const state=fixture();
    if(target==='source')state.schema.migrationHead=oldHead;
    if(target==='version')state.version.body.migrationHead=oldHead;
    if(target==='fleet')state.fleet.body.members[0].migrationHead=oldHead;
    const result=await run(state);
    assert.equal(result.status,'INCOMPLETE');
    assert.equal(result.requiredSchemaMigrations,undefined);
    assert.equal(result.databaseTotalMigrationCount,null);
    privateAbsent(state);
  }
});

test('Prisma directory text is not a SQL migration count or proof of strict readiness',async()=>{
  const state=fixture(),service=inventory(JSON.stringify(state.metadata),TARGET)[0];
  assert.equal(projectLog(line('286 migrations found in prisma/migrations',service),service,NOW),null);
  state.logs.set(service.deploymentId,line(`${EXPECTED_COUNT} migrations found in prisma/migrations`,service));
  const result=await run(state);
  assert.equal(result.status,'INCOMPLETE');
  assert.equal(result.requiredSchemaMigrations.confirmed,false);
  assert.equal(result.databaseTotalMigrationCount,null);
  assert.deepEqual(result.services[0].logs,[{kind:'migration-directories',count:EXPECTED_COUNT,timestamp:'2026-09-30T19:56:00.000Z'}]);
});

test('default dry-plan invokes no source, CLI or HTTP and writes only a plan',async()=>{const state=fixture();state.deps.source=state.deps.cli=state.deps.get=()=>{throw Error('must not call');};const result=await execute(undefined,undefined,state.deps);assert.equal(result.status,'DRY_PLAN_NO_NETWORK');assert.equal(result.mutations,0);assert.equal(state.calls.length,0);privateAbsent(state);});
test('all five verified deployments plus strict SQL evidence and fresh fleet can PASS without emitting raw data',async()=>{const state=fixture(),result=await run(state);assert.equal(result.status,'PASS');assert.equal(result.services.length,5);assert.ok(result.requiredSchemaMigrations.confirmed);assert.equal(result.databaseTotalMigrationCount,null);assert.equal(result.repositorySchema.migrationDirectoryCount,EXPECTED_COUNT);assert.equal(state.calls.filter(args=>args[0]==='logs').length,5);assert.equal(state.gets.length,2);assert.ok(state.calls.every(args=>!args.includes(SECRET)));privateAbsent(state);});
test('a logincompleto message and the build migrationHead alone never prove SQL applied',async()=>{const state=fixture();for(const [key]of state.logs)state.logs.set(key,line(PII,{deploymentId:key}));const result=await run(state);assert.equal(result.status,'INCOMPLETE');assert.equal(result.requiredSchemaMigrations.confirmed,false);assert.ok(result.services.every(row=>row.logs.length===0));privateAbsent(state);});
test('wrong log deployment UUID is rejected even when message claims readiness',async()=>{const state=fixture();state.logs.set(id(101),line(schema3(),{deploymentId:id(999)}));const result=await run(state);assert.equal(result.errorClass,'LOG_DEPLOYMENT_MISMATCH');assert.equal(result.status,'INCOMPLETE');privateAbsent(state);});
test('wrong deployment commit refuses before token capture or logs',async()=>{const state=fixture();state.metadata.environments.edges[0].node.serviceInstances.edges[2].node.latestDeployment.meta.commitHash=OTHER;const result=await run(state);assert.equal(result.errorClass,'TARGET_DEPLOYMENT_NOT_READY');assert.deepEqual(state.calls.map(row=>row[0]),['status']);assert.equal(state.gets.length,0);});
test('wrong project or environment identity cannot reuse successful logs',async()=>{for(const mutation of [state=>state.metadata.id=id(999),state=>state.metadata.environments.edges[0].node.name='staging']){const state=fixture();mutation(state);const result=await run(state);assert.equal(result.status,'INCOMPLETE');assert.equal(state.calls.length,1);}});
test('wrong repository and startup manifest are rejected before token capture',async()=>{for(const field of ['source','manifest']){const state=fixture(),row=state.metadata.environments.edges[0].node.serviceInstances.edges[1].node;if(field==='source')row.source.repo='attacker/repo';else row.latestDeployment.meta.configFile='/restaurant-os/railway.json';const result=await run(state);assert.equal(result.status,'INCOMPLETE');assert.equal(state.calls.length,1);}});
test('duplicate named service fails closed instead of selecting an arbitrary UUID',async()=>{const state=fixture(),edges=state.metadata.environments.edges[0].node.serviceInstances.edges;edges.push(structuredClone(edges[1]));const result=await run(state);assert.equal(result.errorClass,'SERVICE_IDENTITY_MISMATCH');assert.equal(state.calls.length,1);});
test('local target migration identity mismatch rejects before any external operation',async()=>{for(const field of ['migrationCount','migrationHead','schemaFingerprint']){const state=fixture();state.schema[field]=field==='migrationCount'?286:'invalid';const result=await run(state);assert.equal(result.errorClass,'SOURCE_SCHEMA_MISMATCH');assert.equal(state.calls.length,0);}});
test('generic source/network errors are sanitized rather than persisted',async()=>{const state=fixture();state.deps.get=async()=>{throw Error(PII+' '+SECRET);};const result=await run(state);assert.equal(result.status,'INCOMPLETE');assert.equal(result.errorClass,'UNKNOWN_SAFE_FAILURE');privateAbsent(state);});
test('wrong API version identity or fingerprint cannot PASS',async()=>{for(const field of ['commit','service','schemaFingerprint']){const state=fixture();state.version.body[field]='wrong';const result=await run(state);assert.equal(result.errorClass,'API_VERSION_SCHEMA_MISMATCH');assert.equal(state.calls.filter(args=>args[0]==='logs').length,0);}});
test('fleet wrong role, absent component, old SHA and stale timestamp each block SQL conclusion',async()=>{for(const kind of ['role','absent','sha','stale']){const state=fixture();if(kind==='role')state.fleet.body.members[1].role='api';if(kind==='absent')state.fleet.body.members.pop();if(kind==='sha')state.fleet.body.members[1].commit=OTHER;if(kind==='stale')state.fleet.body.members[1].seenAt='2026-09-30T19:58:00.000Z';const result=await run(state);assert.equal(result.status,'INCOMPLETE');assert.equal(state.calls.filter(args=>args[0]==='logs').length,0);privateAbsent(state);}});
test('member from a previous deployment startup cannot prove target rollout',async()=>{const state=fixture();state.fleet.body.members[1].startedAt='2026-09-30T19:54:00.000Z';const result=await run(state);assert.equal(result.errorClass,'FLEET_STALE_OR_PRIOR_DEPLOYMENT');});
test('additional current replicas are allowed only with all five roles and exact target schema',async()=>{const state=fixture();state.fleet.body.members.push({...state.fleet.body.members[1],instance:PII});const result=await run(state);assert.equal(result.status,'PASS');assert.equal(result.fleet.members.length,6);privateAbsent(state);});
test('a later strict schema failure dominates earlier ready message without emitting findings/errorType',async()=>{const state=fixture();state.logs.set(id(101),state.logs.get(id(101))+'\n'+line({event:'onda3_schema_preflight_failed',errorType:PII},{deploymentId:id(101)},'2026-09-30T19:58:00.000Z'));const result=await run(state);assert.equal(result.status,'INCOMPLETE');assert.equal(result.requiredSchemaMigrations.confirmed,false);assert.ok(result.services[0].logs.some(row=>row.kind==='schema3'&&row.ready===false));privateAbsent(state);});
test('schema ready message with findings, timedOut or expanded shape does not override a failed check',async()=>{for(const mutate of [message=>message.findings.push({detail:PII}),message=>message.timedOut=true,message=>message.extra=PII]){const state=fixture(),message=schema3();mutate(message);state.logs.set(id(101),state.logs.get(id(101))+'\n'+line(message,{deploymentId:id(101)},'2026-09-30T19:58:00.000Z'));const result=await run(state);assert.equal(result.status,'INCOMPLETE');privateAbsent(state);}});
test('pre-deployment and future timestamp evidence is ignored instead of attributed to target',async()=>{const state=fixture();state.logs.set(id(101),[line(schema3(),{deploymentId:id(101)},'2026-09-30T19:54:00.000Z'),line(schema3(),{deploymentId:id(101)},'2026-09-30T20:00:10.000Z')].join('\n'));const result=await run(state);assert.equal(result.status,'INCOMPLETE');assert.equal(result.services[0].logs.length,0);});
test('1001 captured lines exceed bound and fail closed instead of silently proving readiness',async()=>{const state=fixture();state.logs.set(id(101),Array(1001).fill(line(PII,{deploymentId:id(101)})).join('\n'));const result=await run(state);assert.equal(result.errorClass,'LOG_LINE_LIMIT_EXCEEDED');privateAbsent(state);});
test('wrong config profile in target logs rejects rather than accepting an older correct profile',async()=>{const state=fixture();state.logs.set(id(101),state.logs.get(id(101))+'\n'+line({code:'PRODUCTION_DEPLOY_PREFLIGHT_OK',name:'consumer'},{deploymentId:id(101)}));const result=await run(state);assert.equal(result.errorClass,'LOG_PROFILE_MISMATCH');});
test('invalid operation or non-SHA argument is closed and never echoed verbatim',async()=>{for(const [operation,target]of [[PII,TARGET],['read-status',SECRET]]){const state=fixture();const result=await execute(operation,target,state.deps);assert.equal(result.errorClass,'ARGS_INVALID');assert.equal(state.calls.length,0);privateAbsent(state);}});
test('direct whitelist projection omits foreign lines and private payload additions',()=>{const service=inventory(JSON.stringify(metadata()),TARGET)[0];assert.equal(projectLog(line(PII,service),service,NOW),null);assert.equal(projectLog(line({code:'PRODUCTION_DEPLOY_PREFLIGHT_OK',name:'api',phone:PII},service),service,NOW),null);assert.equal(projectLog('not JSON '+PII,service,NOW),null);assert.deepEqual(projectLog(line(`${EXPECTED_COUNT} migrations found in prisma/migrations`,service),service,NOW),{kind:'migration-directories',count:EXPECTED_COUNT,timestamp:'2026-09-30T19:56:00.000Z'});});
test('observed Railway promoted envelopes with empty message and RFC3339 nanos can prove strict for all five services',async()=>{const state=fixture(),services=inventory(JSON.stringify(state.metadata),TARGET);for(const service of services)state.logs.set(service.deploymentId,[promoted({code:'PRODUCTION_DEPLOY_PREFLIGHT_OK',name:service.profile},service),promoted(schema2(),service),promoted(schema3(),service)].join('\n'));const result=await run(state);assert.equal(result.status,'PASS');assert.ok(result.services.every(row=>row.logs.length===3));assert.equal(result.services[0].logs[0].timestamp,'2026-09-30T19:56:00.614Z');privateAbsent(state);});
test('CLI combines verified attribute filter with nested-log and Prisma text support',async()=>{const state=fixture();await run(state);for(const call of state.calls.filter(args=>args[0]==='logs')){assert.equal(call[7],LOG_FILTER);for(const marker of ['@code:PRODUCTION_DEPLOY_PREFLIGHT_OK','@code:PRODUCTION_DEPLOY_PREFLIGHT_INTERNAL_ERROR','@event:onda2c_database_preflight','@event:onda2c_database_preflight_failed','@event:onda3_schema_preflight','@event:onda3_schema_preflight_failed','"PRODUCTION_DEPLOY_PREFLIGHT"','"migrations found in prisma/migrations"','"All migrations have been successfully applied"','"No pending migrations to apply"'])assert.ok(call[7].includes(marker));assert.ok(!call.includes('--since'));}privateAbsent(state);});
test('promoted payload with extra business fields cannot bypass exact shape or emit their values',async()=>{for(const payload of [{code:'PRODUCTION_DEPLOY_PREFLIGHT_OK',name:'api',phone:PII},{...schema2(),phone:PII},{...schema3(),accessToken:SECRET}]){const state=fixture(),service=inventory(JSON.stringify(state.metadata),TARGET)[0];state.logs.set(service.deploymentId,[promoted({code:'PRODUCTION_DEPLOY_PREFLIGHT_OK',name:'api'},service),promoted(schema2(),service),promoted(schema3(),service),promoted(payload,service,'2026-09-30T19:58:00.000Z')].join('\n'));const result=await run(state);if(payload.event)assert.equal(result.status,'INCOMPLETE');else assert.equal(result.services[0].logs.filter(row=>row.kind==='config').length,1);privateAbsent(state);}});
test('promoted metadata is closed: conflicting message or unverified severity fails instead of proving ready',async()=>{for(const mutate of [row=>row.message=JSON.stringify(schema3()),row=>row.level=PII]){const state=fixture(),service=inventory(JSON.stringify(state.metadata),TARGET)[0],row=JSON.parse(promoted(schema3(),service));mutate(row);state.logs.set(service.deploymentId,JSON.stringify(row));const result=await run(state);assert.equal(result.status,'INCOMPLETE');assert.equal(result.errorClass,'LOG_PROMOTED_ENVELOPE_INVALID');privateAbsent(state);}});
test('promoted foreign deployment and config profile cannot be attributed to target',async()=>{for(const kind of ['id','profile']){const state=fixture(),service=inventory(JSON.stringify(state.metadata),TARGET)[0];state.logs.set(service.deploymentId,kind==='id'?promoted(schema3(),{deploymentId:id(999)}):promoted({code:'PRODUCTION_DEPLOY_PREFLIGHT_OK',name:'consumer'},service));const result=await run(state);assert.equal(result.status,'INCOMPLETE');assert.equal(result.errorClass,kind==='id'?'LOG_DEPLOYMENT_MISMATCH':'LOG_PROFILE_MISMATCH');privateAbsent(state);}});
test('pre-migration observation cannot prove strict, and is separate from an already proven strict phase',async()=>{for(const ready of [true,false]){const state=fixture(),service=inventory(JSON.stringify(state.metadata),TARGET)[0],pre={...schema2(),phase:'pre-migration',ready};state.logs.set(service.deploymentId,state.logs.get(service.deploymentId)+'\n'+promoted(pre,service,'2026-09-30T19:58:00.000Z'));const result=await run(state);assert.equal(result.status,'PASS');assert.equal(result.services[0].logs.length,3);privateAbsent(state);}const state=fixture(),service=inventory(JSON.stringify(state.metadata),TARGET)[0];state.logs.set(service.deploymentId,promoted({...schema2(),phase:'pre-migration'},service));const result=await run(state);assert.equal(result.status,'INCOMPLETE');assert.equal(result.services[0].logs.length,0);});
test('promoted later failures dominate strict success and never copy findings/errorType',async()=>{for(const payload of [{event:'onda2c_database_preflight_failed',errorType:PII},{event:'onda3_schema_preflight_failed',errorType:PII},{...schema3(),ready:false,findings:[{detail:PII}]},{code:'PRODUCTION_DEPLOY_PREFLIGHT_INTERNAL_ERROR',errorType:PII}]){const state=fixture(),service=inventory(JSON.stringify(state.metadata),TARGET)[0];state.logs.set(service.deploymentId,state.logs.get(service.deploymentId)+'\n'+promoted(payload,service,'2026-09-30T19:58:00.111111111Z'));const result=await run(state);assert.equal(result.status,'INCOMPLETE');assert.equal(result.requiredSchemaMigrations.confirmed,false);privateAbsent(state);}});
test('nanosecond timestamps within one millisecond cannot hide a failure behind rounded ready evidence',async()=>{const state=fixture(),service=inventory(JSON.stringify(state.metadata),TARGET)[0];state.logs.set(service.deploymentId,state.logs.get(service.deploymentId)+'\n'+promoted({event:'onda3_schema_preflight_failed',errorType:PII},service,'2026-09-30T19:58:00.111111111Z')+'\n'+promoted(schema3(),service,'2026-09-30T19:58:00.111999999Z'));const result=await run(state);assert.equal(result.status,'INCOMPLETE');privateAbsent(state);});

test('round6 contract pins 293 and rejects source/version/fleet at prior292 head',async()=>{
 assert.equal(EXPECTED_COUNT,293);assert.equal(MIGRATION,'20261001010000_loyalty_teaser_presentation');
 assert.equal(CHECKSUM,'f3d91f3ab53b805de2ac71be5e6dd2b3c0b7d6681d27c20bfd2cad0f24e93a0e');
 for(const mode of ['sourceCount','sourceHead','version','fleet']){
  const s=fixture();
  if(mode==='sourceCount')s.schema.migrationCount=292;
  if(mode==='sourceHead')s.schema.migrationHead='20261001005000_customer_persistent_identity';
  if(mode==='version')s.version.body.migrationHead='20261001005000_customer_persistent_identity';
  if(mode==='fleet')s.fleet.body.members[0].migrationHead='20261001005000_customer_persistent_identity';
  assert.equal((await run(s)).status,'INCOMPLETE');privateAbsent(s);
 }
});
