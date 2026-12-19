import { api } from '../lib/api';
import { install } from './topics';

export async function createWorld(title: string, premise?: string) {
  const topic = await api.createWorld({ title, premise: premise?.trim() || undefined });
  install(topic);
  return topic;
}
