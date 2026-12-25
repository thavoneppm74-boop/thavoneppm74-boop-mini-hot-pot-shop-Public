import crypto from 'crypto';
import readline from 'readline';

/**
 * Build-time Creator Passcode verifier (separate from install-time passcode).
 * No secret passcode is hardcoded in source code or embedded into the installer.
 * Configure either INSTALLER_CREATOR_PASSCODE or INSTALLER_CREATOR_PASSCODE_HASH (SHA-256 hex)
 * in your build computer's environment before running the installer build.
 * Maximum 3 attempts before cancelling build.
 */

function sha256Hex(value) {
  return crypto.createHash('sha256').update(value.trim(), 'utf8').digest('hex');
}

function safeHexEqual(a, b) {
  try {
    const bufA = Buffer.from(a.toLowerCase(), 'hex');
    const bufB = Buffer.from(b.toLowerCase(), 'hex');
    if (bufA.length !== bufB.length || bufA.length === 0) return false;
    return crypto.timingSafeEqual(bufA, bufB);
  } catch {
    return false;
  }
}

let pipedLines = null;
async function readPipedLine() {
  if (pipedLines === null) {
    pipedLines = await new Promise((resolve) => {
      const chunks = [];
      process.stdin.on('data', (c) => chunks.push(c));
      process.stdin.on('end', () => {
        const raw = Buffer.concat(chunks).toString('utf8');
        resolve(raw.split(/\r?\n/).map((line) => line.trim()));
      });
      process.stdin.on('error', () => resolve([]));
      process.stdin.resume();
    });
  }
  return pipedLines.shift() ?? '';
}

function promptMasked(question) {
  return new Promise((resolve) => {
    if (!process.stdin.isTTY) {
      readPipedLine().then(resolve);
      return;
    }

    const rl = readline.createInterface({
      input: process.stdin,
      output: process.stdout,
      terminal: true,
    });

    process.stdout.write(question);
    const stdin = process.stdin;
    const onData = (char) => {
      const str = char.toString('utf8');
      if (str === '\r' || str === '\n' || str === '\u0004') {
        stdin.removeListener('data', onData);
      } else if (str === '\u0003') {
        process.stdout.write('\n');
        process.exit(1);
      } else {
        readline.clearLine(process.stdout, 0);
        readline.cursorTo(process.stdout, 0);
        process.stdout.write(question + '*'.repeat(rl.line.length));
      }
    };
    stdin.on('data', onData);

    rl.question('', (answer) => {
      stdin.removeListener('data', onData);
      rl.close();
      process.stdout.write('\n');
      resolve(answer.trim());
    });
  });
}

async function main() {
  const plainExpected = (process.env.INSTALLER_CREATOR_PASSCODE || '').trim();
  const hashExpected = (process.env.INSTALLER_CREATOR_PASSCODE_HASH || '').trim();

  if (!plainExpected && !hashExpected) {
    console.error('\n[Build-Time Creator Passcode Required]');
    console.error('ຍັງບໍ່ໄດ້ຕັ້ງຄ່າ INSTALLER_CREATOR_PASSCODE ຫຼື INSTALLER_CREATOR_PASSCODE_HASH ໃນ Environment.');
    console.error('ຕົວຢ່າງ Windows CMD:');
    console.error('  set INSTALLER_CREATOR_PASSCODE=YOUR-BUILD-CODE');
    console.error('ຫຼື PowerShell:');
    console.error('  $env:INSTALLER_CREATOR_PASSCODE="YOUR-BUILD-CODE"\n');
    process.exit(1);
  }

  const expectedHash = hashExpected || sha256Hex(plainExpected);
  const maxAttempts = 3;

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    const entered = await promptMasked(
      `ປ້ອນລະຫັດຜູ້ສ້າງສຳລັບ Build Installer (Attempt ${attempt}/${maxAttempts}): `
    );
    if (entered && safeHexEqual(sha256Hex(entered), expectedHash)) {
      console.log('ຢືນຢັນລະຫັດ Build ສຳເລັດ — ກຳລັງເລີ່ມສ້າງ Mini Hot Pot Shop Installer...\n');
      return;
    }
    console.error(`ລະຫັດບໍ່ຖືກຕ້ອງ (${attempt}/${maxAttempts}).`);
  }

  console.error('\nຍົກເລີກການສ້າງ Installer ຫຼັງຈາກປ້ອນລະຫັດຜິດ 3 ຄັ້ງ.\n');
  process.exit(1);
}

main();
