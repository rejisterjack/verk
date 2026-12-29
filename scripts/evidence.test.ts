import { test, expect } from "bun:test";
import { createHash, generateKeyPairSync, sign } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { verifyCandidate } from "./evidence.mts";

test("candidate approval binds the source, trust anchor, tasks, rows and result bytes", () => {
  const directory = mkdtempSync(join(tmpdir(), "verk-evidence-"));
  try {
    const {privateKey, publicKey} = generateKeyPairSync("ed25519");
    const pem = publicKey.export({format:"pem",type:"spki"}).toString();
    const expected = {commit:"1".repeat(40), reference:"2".repeat(40), version:"0.2.0", run:"123"};
    const result = {id:"T001", command:"bun test", testName:"test", platform:"windows",
      artifact:"result.log", sha256:createHash("sha256").update("passed").digest("hex"),
      exitCode:0, coveredRowIds:["row"]};
    const save = (exitCode = 0) => {
      const bytes = Buffer.from(JSON.stringify({...expected, approved:true, schemaVersion:1,
        results:[{...result,exitCode}]}));
      writeFileSync(join(directory,"candidate.json"),bytes);
      writeFileSync(join(directory,"candidate.sig"),sign(null,bytes,privateKey));
    };
    const check = (target = expected, tasks = ["T001"], rows = ["row"], key = pem) =>
      verifyCandidate(directory,key,target,tasks,rows);
    writeFileSync(join(directory,"result.log"),"passed");
    save();
    expect(check().size).toBe(1);
    expect(() => check({...expected,commit:"3".repeat(40)})).toThrow("mismatch");
    expect(() => check(expected,["T002"])).toThrow("completion");
    expect(() => check(expected,[],["row","other"])).toThrow("contract");
    const other = generateKeyPairSync("ed25519").publicKey.export({format:"pem",type:"spki"}).toString();
    expect(() => check(expected,[],["row"],other)).toThrow("signature");
    save(1);
    expect(() => check()).toThrow("failed");
    save();
    writeFileSync(join(directory,"result.log"),"changed");
    expect(() => check()).toThrow("artifact");
  } finally {
    rmSync(directory,{recursive:true,force:true});
  }
});
