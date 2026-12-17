import motive from './builtins/motive.json';
import omission from './builtins/omission.json';
import exchange from './builtins/exchange.json';
import payoff from './builtins/payoff.json';
import humanity from './builtins/humanity.json';
import society from './builtins/society.json';
import theme from './builtins/theme.json';
import voice from './builtins/voice.json';
import ask from './builtins/ask.json';
import atmosphere from './builtins/atmosphere.json';
import golden3 from './builtins/golden3.json';
import outline from './builtins/outline.json';
import scenes from './builtins/scenes.json';
import { LensSpecSchema } from './spec';

export const BUILTIN_LENSES = [golden3, scenes, atmosphere, ask, outline, humanity, society, theme, voice, motive, omission, exchange, payoff].map((spec) => LensSpecSchema.parse(spec));
