// 检查示范句、引号内长段与无标点的连续汉字。用户输入中的原文引用不算代写。
const GHOSTWRITE_HAN_MIN = 40;

const HAN = /\p{Script=Han}/gu;
const QUOTED = /「([^」]*)」|“([^”]*)”|『([^』]*)』/g;
const SUGGESTION = /(?:改成|改为|写成|换成|示范|例如|比如)[：:]\s*([\p{Script=Han}，。、；：！？…—“”「」『』\s]+)/gu;
const BARE_RUN = new RegExp(`\\p{Script=Han}{${GHOSTWRITE_HAN_MIN},}`, 'u');

const hanCount = (text: string): number => (text.match(HAN) ?? []).length;
const squash = (text: string): string => text.replace(/\s+/g, '');

/** 返回疑似代写的片段，未发现时返回 null。 */
export function findGhostwriting(text: string, artifactText: string): string | null {
  const artifact = squash(artifactText);
  const fromArtifact = (fragment: string): boolean => {
    const value = squash(fragment);
    return value.length > 0 && artifact.includes(value);
  };
  for (const match of text.matchAll(QUOTED)) {
    const inner = match[1] ?? match[2] ?? match[3] ?? '';
    if (hanCount(inner) >= GHOSTWRITE_HAN_MIN && !fromArtifact(inner)) return inner;
  }
  for (const match of text.matchAll(SUGGESTION)) {
    const fragment = (match[1] ?? '').replace(/[「」“”『』]/g, '');
    if (hanCount(fragment) >= GHOSTWRITE_HAN_MIN && !fromArtifact(fragment)) return fragment;
  }
  const bare = BARE_RUN.exec(text.replace(QUOTED, ' '));
  if (bare && !fromArtifact(bare[0])) return bare[0];
  return null;
}
