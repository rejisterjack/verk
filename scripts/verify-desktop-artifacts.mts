import { readdir, stat, writeFile } from "node:fs/promises";
import { basename, join } from "node:path";

const help = `Verify Verk desktop release artifacts

Usage:
  bun scripts/verify-desktop-artifacts.mts --help
  bun scripts/verify-desktop-artifacts.mts --directory <path> --version <semver>
    [--require-updater] [--require-platforms <target,target>] [--require-provenance]
    [--write-checksums | --verify-checksums]

Checks recognized installer names, non-empty files, release-version consistency,
duplicate names, updater signatures, latest.json asset references, and SHA-256.
`;

const args = process.argv.slice(2);
if (args.includes("--help") || args.length === 0) {
  process.stdout.write(help);
  process.exit(0);
}

function value(flag: string): string | undefined {
  const index = args.indexOf(flag);
  return index >= 0 ? args[index + 1] : undefined;
}

const directory = value("--directory");
const version = value("--version");
if (!directory || !version) throw new Error("--directory and --version are required");
if (!/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/.test(version)) throw new Error("--version must be SemVer");

const names = (await readdir(directory)).sort();
if (new Set(names).size !== names.length) throw new Error("Duplicate artifact names detected");
const recognized = names.filter((name) =>
  /\.(?:dmg|msi|exe|deb|AppImage|zip|gz|sig|intoto\.jsonl)$/i.test(name)
    || name === "latest.json"
    || name === "SHA256SUMS",
);
if (recognized.length === 0) throw new Error("No recognized desktop artifacts found");
const releaseAssets = recognized.filter(
  (name) => name !== "SHA256SUMS" && !name.endsWith(".sig") && !name.endsWith(".intoto.jsonl"),
);
if (releaseAssets.length === 0) throw new Error("No release payload artifacts found");
for (const name of recognized) {
  const metadata = await stat(join(directory, name));
  if (!metadata.isFile() || metadata.size === 0) throw new Error(`Artifact is empty: ${name}`);
}

const installers = recognized.filter((name) => /\.(?:dmg|msi|exe|deb|AppImage)$/i.test(name));
for (const name of installers) {
  if (!name.includes(version)) throw new Error(`Artifact does not include version ${version}: ${name}`);
}

if (args.includes("--require-updater")) {
  if (!names.includes("latest.json")) throw new Error("latest.json is required");
  const signatures = new Set(names.filter((name) => name.endsWith(".sig")));
  if (signatures.size === 0) throw new Error("Updater signatures are required");
  const manifest = JSON.parse(await Bun.file(join(directory, "latest.json")).text()) as {
    version?: string;
    platforms?: Record<string, { url?: string; signature?: string }>;
  };
  if (manifest.version !== version) throw new Error("latest.json version mismatch");
  const platforms = Object.entries(manifest.platforms ?? {});
  if (platforms.length === 0) throw new Error("latest.json has no platform entries");
  const requiredPlatforms = (value("--require-platforms") ?? "")
    .split(",")
    .map((entry) => entry.trim())
    .filter(Boolean);
  for (const platform of requiredPlatforms) {
    if (!manifest.platforms?.[platform]) throw new Error(`latest.json is missing required platform ${platform}`);
  }
  const manifestAssets = new Set<string>();
  for (const [platform, entry] of platforms) {
    if (!entry.url?.startsWith("https://")) throw new Error(`${platform} updater URL must use HTTPS`);
    if (!entry.signature) throw new Error(`${platform} updater signature is missing`);
    const asset = basename(new URL(entry.url).pathname);
    if (!names.includes(asset)) throw new Error(`${platform} updater asset is absent: ${asset}`);
    if (manifestAssets.has(asset)) throw new Error(`Updater asset is reused across platforms: ${asset}`);
    manifestAssets.add(asset);
  }
}

if (args.includes("--require-provenance")) {
  const provenance = recognized.filter((name) => name.endsWith(".intoto.jsonl"));
  if (provenance.length === 0) throw new Error("GitHub build provenance is required");
}

const checksumLines: string[] = [];
for (const name of recognized.filter((entry) => entry !== "SHA256SUMS")) {
  const hasher = new Bun.CryptoHasher("sha256");
  hasher.update(await Bun.file(join(directory, name)).arrayBuffer());
  checksumLines.push(`${hasher.digest("hex")}  ${name}`);
}
if (args.includes("--write-checksums")) {
  await writeFile(join(directory, "SHA256SUMS"), `${checksumLines.join("\n")}\n`, "utf8");
}
if (args.includes("--verify-checksums")) {
  if (!names.includes("SHA256SUMS")) throw new Error("SHA256SUMS is required");
  const expected = new Set(checksumLines);
  const actual = new Set(
    (await Bun.file(join(directory, "SHA256SUMS")).text())
      .split("\n")
      .map((line) => line.trim())
      .filter(Boolean),
  );
  for (const line of expected) {
    if (!actual.has(line)) throw new Error(`Checksum mismatch: ${line.slice(66)}`);
  }
  for (const line of actual) {
    if (!expected.has(line)) throw new Error(`Unexpected checksum entry: ${line.slice(66)}`);
  }
}
process.stdout.write(`${checksumLines.join("\n")}\n`);
