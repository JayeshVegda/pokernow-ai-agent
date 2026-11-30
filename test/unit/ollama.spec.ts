import { expect } from 'chai';
import { AIServiceFactory } from '../../app/helpers/ai-service-factory.ts';
import { OllamaService } from '../../app/services/ai/ollama-service.ts';

describe('OllamaService test with qwen3.5:4b', function() {
    this.timeout(35000);

    it('should create an OllamaService instance from factory', () => {
        const factory = new AIServiceFactory();
        const service = factory.createAIService('Ollama', 'qwen3.5:4b', 'neutral');
        expect(service).to.be.an.instanceOf(OllamaService);
        expect(service.getModelName()).to.equal('qwen3.5:4b');
    });

    it('should query Ollama qwen model and return parsed action', async () => {
        const factory = new AIServiceFactory();
        const service = factory.createAIService('Ollama', 'qwen3.5:4b', 'neutral');
        service.init();

        const prompt = "Help me decide my action in No Limit Hold'em poker. I'm in the BTN position with a stack size of 100 BB.\n" +
            "It is 6-handed, and the current street is: preflop.\n" +
            "There are currently no community cards showing.\n" +
            "My hole cards are: Ah, Kd\n" +
            "Respond in this format: {action, bet_size_in_BBs BB} two sentence reason. Example: {raise, 3 BB} Top pair justifies a raise. Opponents are loose.";

        const response = await service.query(prompt, []);
        console.log("Parsed Bot Action:", response.bot_action);
        expect(response.bot_action).to.have.property('action_str');
        expect(response.bot_action).to.have.property('bet_size_in_BBs');
        expect(['bet', 'raise', 'call', 'check', 'fold', 'all-in']).to.include(response.bot_action.action_str);
    });

    it('should query Ollama with rich DecisionContext prompt and parse JSON action', async () => {
        const { Game } = await import('../../app/models/game.ts');
        const { Table } = await import('../../app/models/table.ts');
        const { constructQuery } = await import('../../app/helpers/construct-query-helper.ts');

        const table = new Table(null as any);
        const game = new Game("test_002", table, 20, 10, "NLH", 30);
        table.setIdToName(new Map([["h1", "Hero"], ["v1", "Villain"]]));
        table.setNameToId(new Map([["Hero", "h1"], ["Villain", "v1"]]));
        table.setIdToStack(new Map([["h1", 100], ["v1", 100]]));
        table.getPlayerPositions().set("h1", "BU");
        table.getPlayerPositions().set("v1", "BB");
        table.setPot(6);
        table.setStreet("flop");
        table.setRunout("Ks, 8c, 3d");
        table.setNumPlayers(2);
        table.setPlayersInPot(2);

        game.createAndSetHero("h1", ["Ah", "Kd"], 100);

        const prompt = constructQuery(game);

        const factory = new AIServiceFactory();
        const service = factory.createAIService('Ollama', 'qwen3.5:4b', 'pro');
        service.init();

        const response = await service.query(prompt, []);
        console.log("Ollama Structured Response Parsed:", response.bot_action);
        expect(response.bot_action).to.have.property('action_str');
        expect(['bet', 'raise', 'call', 'check', 'fold', 'all-in']).to.include(response.bot_action.action_str);
    });
});

