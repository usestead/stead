import { ValidationPipe } from '@nestjs/common';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { Test } from '@nestjs/testing';

import { ListSkillMentionsQueryDto } from './dto/skill-mentions.dto';
import { SkillMentionsService } from './inspection/skill-mentions.service';
import { SkillMentionsController } from './skill-mentions.controller';

const CHAT_ID = '0b6f5499-dde4-43cf-89fe-037998a0fe64';

/** The document the controller publishes, built from its decorators alone. */
async function documentOf() {
  const moduleRef = await Test.createTestingModule({
    controllers: [SkillMentionsController],
    providers: [{ provide: SkillMentionsService, useValue: {} }],
  }).compile();

  const app = moduleRef.createNestApplication();
  await app.init();

  const document = SwaggerModule.createDocument(
    app,
    new DocumentBuilder().build(),
  );

  await app.close();

  return document;
}

describe('SkillMentionsController', () => {
  it('lists for the session owner and the Chat of the query', async () => {
    const answer = { items: [], complete: true };

    const list = vi
      .fn<SkillMentionsService['list']>()
      .mockResolvedValue(answer);

    const controller = new SkillMentionsController({ list });

    await expect(
      controller.listSkillMentions('user-1', { chatId: CHAT_ID }),
    ).resolves.toBe(answer);
    await controller.listSkillMentions('user-1', {});
    expect(list.mock.calls).toEqual([
      ['user-1', CHAT_ID],
      ['user-1', undefined],
    ]);
  });

  it('publishes the statuses, and an entry with no field for a path', async () => {
    const document = await documentOf();
    const operation = document.paths['/api/v1/skills/mentions']?.get;

    expect(operation).toMatchObject({
      operationId: 'listSkillMentions',
      tags: ['skills'],
      parameters: [
        {
          name: 'chatId',
          in: 'query',
          required: false,
          schema: { type: 'string', format: 'uuid' },
        },
      ],
    });
    expect(Object.keys(operation?.responses ?? {})).toEqual([
      '200',
      '400',
      '401',
      '404',
      '429',
    ]);
    expect(document.components?.schemas).toMatchObject({
      SkillMentionCollectionResponse: {
        required: ['items', 'complete'],
        properties: {
          items: {
            items: { $ref: '#/components/schemas/SkillMentionResponse' },
          },
        },
      },
    });
    expect(document.components?.schemas?.['SkillMentionResponse']).toEqual({
      type: 'object',
      required: ['name', 'description', 'origin'],
      properties: {
        name: { type: 'string' },
        description: { type: 'string' },
        origin: { type: 'string', enum: ['operator', 'workspace'] },
      },
    });
  });
});

describe('ListSkillMentionsQueryDto', () => {
  const pipe = new ValidationPipe({ transform: true, whitelist: true });

  const parse = (value: { readonly chatId?: string }) =>
    pipe.transform(value, {
      type: 'query',
      metatype: ListSkillMentionsQueryDto,
    });

  it('takes no Chat or one UUID', async () => {
    await expect(parse({})).resolves.toEqual({});
    await expect(parse({ chatId: CHAT_ID })).resolves.toEqual({
      chatId: CHAT_ID,
    });
    await expect(parse({ chatId: 'x' })).rejects.toThrow('Bad Request');
    await expect(parse({ chatId: '' })).rejects.toThrow('Bad Request');
  });
});
