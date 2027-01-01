import { describe, expect, test } from 'bun:test';
import { Core } from '../src/core';

const url = (baseUrl: string, path: string) => new Core({ apiKey: 'eg_test', baseUrl }).url(path);

describe('Core.url', () => {
  test('does not double /api/v1 when the API returns an /api/v1/ path', () => {
    expect(url('https://h.example/api/v1', '/api/v1/files')).toBe('https://h.example/api/v1/files');
  });

  test('does not double /v1 when the API returns an /api/v1/ path', () => {
    expect(url('https://h.example/v1', '/api/v1/files')).toBe('https://h.example/v1/files');
  });

  test('joins an /api/v1/ path onto a base ending in /api', () => {
    expect(url('https://h.example/api', '/api/v1/files')).toBe('https://h.example/api/v1/files');
  });

  test('joins a /v1/ path onto a base ending in /api/v1', () => {
    expect(url('https://h.example/api/v1', '/v1/files')).toBe('https://h.example/api/v1/files');
  });

  test('maps an /api/v1/ path onto a bare origin', () => {
    expect(url('https://h.example', '/api/v1/files')).toBe('https://h.example/v1/files');
    expect(url('https://h.example', '/v1/files')).toBe('https://h.example/v1/files');
  });
});
