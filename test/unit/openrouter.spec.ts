import { expect } from 'chai';
import dotenv from 'dotenv';
import { AIServiceFactory } from '../../app/helpers/ai-service-factory.ts';
import { OpenRouterService } from '../../app/services/ai/openrouter-service.ts';

dotenv.config();

describe('OpenRouterService tests with free models', function() {
    this.timeout(35000);

    it('should create an OpenRouterService instance from factory', () => {
        const factory = new AIServiceFactory();
        const service = factory.createAIService('OpenRouter', 'openrouter/free', 'neutral');
        expect(service).to.be.an.instanceOf(OpenRouterService);
        expect(service.getModelName()).to.equal('openrouter/free');
    });

    it('should query openrouter/free and return parsed poker action', async () => {
        const factory = new AIServiceFactory();
        const service = factory.createAIService('OpenRouter', 'openrouter/free', 'neutral');
        service.init();

        const prompt = "Help me decide my action in No Limit Hold'em poker. I'm in the BTN position with a stack size of 100 BB.\n" +
            "It is 6-handed, and the current street is: preflop.\n" +
            "There are currently no community cards showing.\n" +
            "My hole cards are: Ah, Kd\n" +
            "Respond in this format: {action, bet_size_in_BBs BB} two sentence reason. Example: {raise, 3 BB} Top pair justifies a raise. Opponents are loose.";

        const response = await service.query(prompt, []);
        console.log("Parsed Bot Action (Nex-N2.5-Mini):", response.bot_action);
        expect(response.bot_action).to.have.property('action_str');
        expect(response.bot_action).to.have.property('bet_size_in_BBs');
        expect(['bet', 'raise', 'call', 'check', 'fold', 'all-in']).to.include(response.bot_action.action_str);
    });

    it('should query OpenRouter with rich DecisionContext prompt and parse JSON action', async () => {
        const { Game } = await import('../../app/models/game.ts');
        const { Table } = await import('../../app/models/table.ts');
        const { constructQuery } = await import('../../app/helpers/construct-query-helper.ts');

        const table = new Table(null as any);
        const game = new Game("test_openrouter_001", table, 20, 10, "NLH", 30);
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
        const service = factory.createAIService('OpenRouter', 'openrouter/free', 'pro');
        service.init();

        const response = await service.query(prompt, []);
        console.log("OpenRouter Structured Response Parsed:", response.bot_action);
        expect(response.bot_action).to.have.property('action_str');
        expect(['bet', 'raise', 'call', 'check', 'fold', 'all-in']).to.include(response.bot_action.action_str);
    });
});

