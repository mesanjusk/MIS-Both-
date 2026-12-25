require('../helpers/mongoSetup');
jest.mock('../../src/middleware/auth', () => ({ requireAuth: (_req, _res, next) => next() }));

const express = require('express');
const request = require('supertest');
const Template = require('../../src/repositories/itemWorkflowTemplate');

const app = express().use('/', require('../../src/routes/workflowTemplate'));

test('a template can be read by its uuid or its database id', async () => {
  const template = await Template.create({ template_uuid: 'tpl-1', itemNamePattern: 'Card', steps: [] });
  for (const id of ['tpl-1', String(template._id)]) {
    const res = await request(app).get(`/${id}`);
    expect(res.status).toBe(200);
    expect(res.body.result.template_uuid).toBe('tpl-1');
  }
});

test('an unknown template is a 404', async () => {
  await Template.create({ template_uuid: 'tpl-1', itemNamePattern: 'Card', steps: [] });
  expect((await request(app).get('/nope')).status).toBe(404);
});
