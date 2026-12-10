import ask from './builtins/ask.json';
import atmosphere from './builtins/atmosphere.json';
import golden3 from './builtins/golden3.json';
import outline from './builtins/outline.json';
import scenes from './builtins/scenes.json';
import { LensSpecSchema } from './spec';

export const BUILTIN_LENSES = [golden3, scenes, atmosphere, ask, outline].map((spec) => LensSpecSchema.parse(spec));
