import { createHash } from "node:crypto";
import { copyFile, mkdir, readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const projectRoot = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
);
const packageRoot = path.join(projectRoot, "node_modules", "stockfish");

const expectedPackageVersion = "18.0.8";
const files = [
  {
    source: path.join(packageRoot, "bin", "stockfish-18-lite-single.js"),
    destination: path.join(
      projectRoot,
      "public",
      "stockfish",
      "stockfish-18-lite-single.js",
    ),
    sha256: "5243fd9b276cab7dfe3ad1d43ab9ead73568fac76468c614242977a210c4a391",
  },
  {
    source: path.join(packageRoot, "bin", "stockfish-18-lite-single.wasm"),
    destination: path.join(
      projectRoot,
      "public",
      "stockfish",
      "stockfish-18-lite-single.wasm",
    ),
    sha256: "a8fbc05ec6920b56d7485826dcb02c5ffd2826bcbf751cf973046f237a9096f1",
  },
  {
    source: path.join(packageRoot, "Copying.txt"),
    destination: path.join(
      projectRoot,
      "public",
      "licenses",
      "stockfish-GPL-3.0.txt",
    ),
    sha256: "0b383d5a63da644f628d99c33976ea6487ed89aaa59f0b3257992deac1171e6b",
  },
];

async function sha256(filePath) {
  const data = await readFile(filePath);
  return createHash("sha256").update(data).digest("hex");
}

const packageJson = JSON.parse(
  await readFile(path.join(packageRoot, "package.json"), "utf8"),
);

if (packageJson.version !== expectedPackageVersion) {
  throw new Error(
    `Refusing to copy Stockfish ${packageJson.version}; expected ${expectedPackageVersion}. ` +
      "Audit the new distribution and update this script's hashes first.",
  );
}

for (const file of files) {
  const sourceHash = await sha256(file.source);
  if (sourceHash !== file.sha256) {
    throw new Error(
      `Stockfish source hash mismatch for ${path.basename(file.source)}: ` +
        `expected ${file.sha256}, received ${sourceHash}`,
    );
  }

  await mkdir(path.dirname(file.destination), { recursive: true });
  await copyFile(file.source, file.destination);

  const destinationHash = await sha256(file.destination);
  if (destinationHash !== file.sha256) {
    throw new Error(`Copied file failed verification: ${file.destination}`);
  }

  console.log(
    `Copied ${path.relative(projectRoot, file.destination)} (${destinationHash})`,
  );
}
