'use strict';
const fs=require('node:fs');
const path=require('node:path');
const Database=require('../database');

async function main(){
  const [source,destination]=process.argv.slice(2);
  if(!source||!destination||!fs.statSync(source).isFile())throw Error('Usage: node scripts/backup.js SOURCE DESTINATION');
  const target=path.resolve(destination);
  const lock=fs.openSync(target,'wx',0o600);
  fs.closeSync(lock);
  const db=new Database(source,{readOnly:true});
  try {
    await db.snapshot(target);
    const result=new Database(target,{readOnly:true});
    try {
      if(result.prepare('PRAGMA integrity_check').get().integrity_check!=='ok')
        throw Error('Integrity check failed');
      if(result.prepare('PRAGMA foreign_key_check').all().length)
        throw Error('Foreign key check failed');
    } finally {result.close()}
  } catch(error){
    fs.rmSync(target,{force:true});
    throw error;
  } finally {db.close()}
  console.log('SQLite snapshot verified');
}
main().catch(e=>{console.error(e.message);process.exitCode=1});
