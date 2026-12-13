// Starts the real server entry point the way Render does and fails if it
// crashes while registering routes (for example a route pointing at a
// handler that was removed). The DB URI points nowhere, so no data is touched.
const { spawn } = require('child_process');
const path = require('path');

jest.setTimeout(30000);

test('src/index.js boots without crashing', (done) => {
  const child = spawn(process.execPath, [path.join(__dirname, '../src/index.js')], {
    env: {
      ...process.env,
      NODE_ENV: 'test',
      PORT: '0',
      MONGO_URI: 'mongodb://127.0.0.1:1/boot-check',
      ACCESS_TOKEN_SECRET: 'boot-check',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let output = '';
  child.stdout.on('data', (d) => { output += d; });
  child.stderr.on('data', (d) => { output += d; });
  const timer = setTimeout(() => { child.kill('SIGKILL'); }, 8000);
  child.on('exit', (code, signal) => {
    clearTimeout(timer);
    expect(output).not.toMatch(/Uncaught exception|requires a callback function/);
    expect(signal).toBe('SIGKILL'); // still running when we stopped it
    done();
  });
});
