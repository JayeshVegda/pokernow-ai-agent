import { PokerNowControllerService } from './services/controller-service.ts';

async function main() {
    const controller = new PokerNowControllerService();

    process.on('SIGINT', () => {
        console.log('\nStopping PokerNow Gamepad Bridge... Goodbye!');
        process.exit(0);
    });

    try {
        await controller.start();
    } catch (err: any) {
        console.error('Fatal Error:', err.message);
        process.exit(1);
    }
}

main();
