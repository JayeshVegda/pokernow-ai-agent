import fs from 'fs';

const devicePath = fs.existsSync('/dev/input/by-id/usb-ShanWan_PC_PS3_Android_GamePad-joystick')
    ? '/dev/input/by-id/usb-ShanWan_PC_PS3_Android_GamePad-joystick'
    : '/dev/input/js0';

if (!fs.existsSync(devicePath)) {
    console.error(`❌ Controller not found at ${devicePath}`);
    process.exit(1);
}

console.log('======================================================');
console.log('🎮 Gamepad Live Input Tester');
console.log('======================================================');
console.log(`Listening to device: ${devicePath}`);
console.log('Press any button or move sticks/D-pad on your controller.');
console.log('Press Ctrl+C to exit.\n');

// Label mapping
const BUTTON_MAP: Record<number, { ps: string; xbox: string; desc: string }> = {
    0:  { ps: '✕ (Cross)',     xbox: 'A (Bottom)',    desc: 'Primary Action / South' },
    1:  { ps: '◯ (Circle)',    xbox: 'B (Right)',     desc: 'Back / Cancel / East' },
    2:  { ps: 'Button 2',      xbox: 'Button 2',      desc: 'Aux' },
    3:  { ps: '▢ (Square)',    xbox: 'X (Left)',      desc: 'West' },
    4:  { ps: '△ (Triangle)',  xbox: 'Y (Top)',       desc: 'North' },
    5:  { ps: 'Button 5',      xbox: 'Button 5',      desc: 'Aux' },
    6:  { ps: 'L1 (Bumper)',   xbox: 'LB (Bumper)',   desc: 'Left Shoulder' },
    7:  { ps: 'R1 (Bumper)',   xbox: 'RB (Bumper)',   desc: 'Right Shoulder' },
    8:  { ps: 'L2 (Trigger)',  xbox: 'LT (Trigger)',  desc: 'Left Trigger' },
    9:  { ps: 'R2 (Trigger)',  xbox: 'RT (Trigger)',  desc: 'Right Trigger' },
    10: { ps: 'SELECT',        xbox: 'BACK / View',   desc: 'Select / Back' },
    11: { ps: 'START',         xbox: 'START / Menu',  desc: 'Start / Menu' },
    12: { ps: 'PS / HOME',     xbox: 'Xbox / HOME',   desc: 'Home / Mode' },
    13: { ps: 'L3',            xbox: 'LS Click',      desc: 'Left Thumbstick Click' },
    14: { ps: 'R3',            xbox: 'RS Click',      desc: 'Right Thumbstick Click' },
};

const AXIS_NAMES: Record<number, string> = {
    0: 'Left Stick X',
    1: 'Left Stick Y',
    2: 'Right Stick X',
    3: 'Right Stick Y',
    4: 'L2 Trigger (Analog)',
    5: 'R2 Trigger (Analog)',
    6: 'D-Pad Left/Right (Hat0X)',
    7: 'D-Pad Up/Down (Hat0Y)',
};

const fd = fs.openSync(devicePath, 'r');
const buf = Buffer.alloc(8);

const lastAxisStates: Record<number, number> = {};

function readLoop() {
    fs.read(fd, buf, 0, 8, null, (err, bytesRead) => {
        if (err) {
            console.error('Read error:', err.message);
            return;
        }
        if (bytesRead === 8) {
            const time = buf.readUInt32LE(0);
            const value = buf.readInt16LE(4);
            const type = buf.readUInt8(6);
            const number = buf.readUInt8(7);

            const isInit = (type & 0x80) !== 0;
            const eventType = type & ~0x80;

            if (!isInit) {
                if (eventType === 1) {
                    // Button
                    const state = value === 1 ? '🟢 PRESSED ' : '⚪ RELEASED';
                    const info = BUTTON_MAP[number] || { ps: `Btn ${number}`, xbox: `Btn ${number}`, desc: 'Unknown' };
                    console.log(`[Button ${number.toString().padStart(2)}] ${state} | PS: ${info.ps.padEnd(14)} | Xbox: ${info.xbox.padEnd(14)} (${info.desc})`);
                } else if (eventType === 2) {
                    // Axis
                    const axisName = AXIS_NAMES[number] || `Axis ${number}`;
                    
                    // Filter jitter for analog sticks
                    if (number === 6) {
                        // D-Pad X
                        const dir = value < -16000 ? 'LEFT ◀' : value > 16000 ? 'RIGHT ▶' : 'CENTER';
                        if (lastAxisStates[number] !== (value < -16000 ? -1 : value > 16000 ? 1 : 0)) {
                            lastAxisStates[number] = value < -16000 ? -1 : value > 16000 ? 1 : 0;
                            console.log(`[D-Pad X   ] 🕹️  ${dir} (Raw: ${value})`);
                        }
                    } else if (number === 7) {
                        // D-Pad Y
                        const dir = value < -16000 ? 'UP ▲' : value > 16000 ? 'DOWN ▼' : 'CENTER';
                        if (lastAxisStates[number] !== (value < -16000 ? -1 : value > 16000 ? 1 : 0)) {
                            lastAxisStates[number] = value < -16000 ? -1 : value > 16000 ? 1 : 0;
                            console.log(`[D-Pad Y   ] 🕹️  ${dir} (Raw: ${value})`);
                        }
                    } else if (Math.abs(value) > 16000) {
                        // Stick pushed significantly
                        const bucket = Math.round(value / 16000);
                        if (lastAxisStates[number] !== bucket) {
                            lastAxisStates[number] = bucket;
                            console.log(`[${axisName.padEnd(10)}] 🕹️  Deflected: ${value}`);
                        }
                    } else if (Math.abs(value) < 4000 && lastAxisStates[number] !== 0) {
                        lastAxisStates[number] = 0;
                    }
                }
            }
        }
        setImmediate(readLoop);
    });
}

readLoop();
