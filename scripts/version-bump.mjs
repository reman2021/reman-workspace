import { readFileSync, writeFileSync } from 'node:fs';
import { compare, minimumFor, validVersion } from './release.mjs';

const target = process.env.npm_package_version;
const manifest = JSON.parse(readFileSync('manifest.json', 'utf8'));
const versions = JSON.parse(readFileSync('versions.json', 'utf8'));
if (![target, manifest.version, manifest.minAppVersion].every(validVersion) ||
	compare(target, manifest.version) <= 0 || Object.keys(versions).some(key => compare(key, target) >= 0)) {
	throw Error('新版本必须为高于当前版本及已有映射的稳定版本号');
}

// 回调至历史宿主要求时，仍须覆盖最近生效的不同要求。
if (minimumFor(versions, target) !== manifest.minAppVersion) {
	versions[target] = manifest.minAppVersion;
	writeFileSync('versions.json', JSON.stringify(versions, null, '\t') + '\n');
}
manifest.version = target;
writeFileSync('manifest.json', JSON.stringify(manifest, null, '\t') + '\n');
