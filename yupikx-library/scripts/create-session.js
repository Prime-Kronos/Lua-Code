const readline = require('node:readline/promises');
const { stdin, stdout } = require('node:process');
const { TelegramClient } = require('teleproto');
const { StringSession } = require('teleproto/sessions');

const apiId = Number(process.env.API_ID || 0);
const apiHash = process.env.API_HASH || '';
if (!apiId || !apiHash) {
  console.error('Set API_ID and API_HASH in your local Termux environment first.');
  process.exit(1);
}

const rl = readline.createInterface({ input: stdin, output: stdout });
const ask = async (label) => (await rl.question(label)).trim();
const client = new TelegramClient(new StringSession(''), apiId, apiHash, {
  connectionRetries: 3,
  requestRetries: 2
});

(async () => {
  try {
    await client.start({
      phoneNumber: () => ask('Telegram phone number (international format): '),
      phoneCode: () => ask('Login code from Telegram: '),
      password: () => ask('Two-step verification password (if enabled): '),
      onError: (error) => console.error('Telegram login:', error.message || error)
    });
    console.log('\nSESSION_STRING (keep private; do not send it in chat):\n');
    console.log(client.session.save());
    console.log('\nPaste this value only into Render → yupikx-library → Environment → SESSION_STRING.');
  } catch (error) {
    console.error('Could not create Telegram session:', error.message || error);
    process.exitCode = 1;
  } finally {
    await client.disconnect().catch(() => {});
    rl.close();
  }
})();
