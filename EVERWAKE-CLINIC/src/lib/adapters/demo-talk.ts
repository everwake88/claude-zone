import type { Draft, Section } from "../visit/report";
import type { Speaker } from "../visit/talk";

/** A report line for the sample conversation: its words, and which lines (counted from 1) they came from. */
type Noted = [text: string, lines: number[], bold?: true];
export type DemoTalk = {
  lines: [Speaker, string][];
  report: Record<Section, Noted[]> & { answers: [question: string, ...Noted][] };
  back: { said: string; lines: number[]; days: number };
};

/**
 * Two written consultations, played when no speech service or AI key is connected, for sample
 * patients only. The report is written here too; it goes through the same checks as a real one, so
 * stopping halfway drops every line whose words haven't been said yet.
 */
const HEART: DemoTalk = {
  lines: [
    ["doctor", "أهلًا وسهلًا، اتفضل. إيه اللي تاعبك؟"],
    ["patient", "بقالي أسبوعين بنهج لما بطلع السلم يا دكتور."],
    ["doctor", "النهجان ده بييجي من كام دور؟"],
    ["patient", "من تاني دور كده لازم أقف آخد نفسي."],
    ["doctor", "فيه وجع في صدرك معاه؟"],
    ["patient", "لا، وجع لا، بس بحس بخفقان بالليل وأنا نايم."],
    ["doctor", "رجلك بتورم؟"],
    ["patient", "آه، الجزمة بتبقى ضيقة عليا آخر النهار."],
    ["doctor", "بتاخد علاج الضغط بانتظام؟ إنت كنت على Concor خمسة."],
    ["patient", "بصراحة بنساه، يعني يومين تلاتة في الأسبوع مش باخده."],
    ["doctor", "حد في العيلة عنده قلب؟"],
    ["patient", "والدي عمل قسطرة وهو عنده خمسين سنة."],
    ["doctor", "خليني أقيس الضغط… 150 على 95. وفيه ورم بسيط في الرجلين الاتنين. القلب منتظم والصدر نضيف."],
    ["doctor", "ده ضغط عالي مش متظبط عشان العلاج مش منتظم. نرجع على Concor 5 كل يوم الصبح من غير ما تنسى، ونقلل الملح."],
    ["patient", "حاضر. وأنسى إزاي بس، هحط منبه."],
    ["doctor", "عايز منك Echo على القلب، وتحليل وظايف كلى ودهون."],
    ["patient", "التحليل صايم يا دكتور؟"],
    ["doctor", "الدهون آه، المعمل هيقولك. وتعالى لي بعد أسبوعين ومعاك قياسات الضغط."],
  ],
  report: {
    complaint: [["بينهج لما يطلع السلم، بقاله أسبوعين", [2], true]],
    answers: [
      ["النهجان بييجي من كام دور؟", "من تاني دور بيقف ياخد نفسه", [3, 4], true],
      ["فيه وجع في الصدر؟", "لا، بس خفقان بالليل وهو نايم", [5, 6], true],
      ["الرجل بتورم؟", "آه، الجزمة بتبقى ضيقة آخر النهار", [7, 8]],
      ["بياخد علاج الضغط بانتظام؟", "بينساه يومين تلاتة في الأسبوع", [9, 10], true],
    ],
    history: [["والده عمل قسطرة وهو عنده خمسين سنة", [12]], ["على Concor خمسة", [9]]],
    findings: [["الضغط 150 على 95", [13], true], ["ورم بسيط في الرجلين الاتنين", [13]], ["القلب منتظم والصدر نضيف", [13]]],
    diagnosis: [["ضغط عالي مش متظبط، عشان العلاج مش منتظم", [14]]],
    plan: [["Concor 5 كل يوم الصبح من غير نسيان", [14], true], ["يقلل الملح", [14]], ["يجيب معاه قياسات الضغط", [18]]],
    tests: [["Echo على القلب", [16]], ["وظايف كلى", [16]], ["دهون، صايم", [16, 18]]],
  },
  back: { said: "تعالى لي بعد أسبوعين ومعاك قياسات الضغط", lines: [18], days: 14 },
};

const CHILD: DemoTalk = {
  lines: [
    ["doctor", "أهلًا، ماله البطل بتاعنا؟"],
    ["patient", "بيكح بقاله أربع أيام يا دكتور، وبالليل أكتر."],
    ["doctor", "فيه سخونية؟ وصلت كام؟"],
    ["patient", "أول يومين كانت 38 ونص، وامبارح مجتش."],
    ["doctor", "بياكل ويشرب كويس؟"],
    ["patient", "الأكل قليل، بس بيشرب."],
    ["doctor", "عنده حساسية من أي دوا؟"],
    ["patient", "آه، البنسلين عمله طفح جلدي السنة اللي فاتت."],
    ["doctor", "طب خد نفس يا حبيبي… الصدر نضيف، والزور محتقن شوية، والودان سليمة."],
    ["doctor", "ده دور برد فيروسي، مش محتاج مضاد حيوي. سوايل دافية، وCetal لو سخن فوق 38."],
    ["patient", "كل كام ساعة يا دكتور؟"],
    ["doctor", "كل 6 ساعات لو محتاج بس. ولو السخونية رجعت أو نفسه بقى سريع كلميني على طول."],
    ["patient", "حاضر، شكرًا يا دكتور."],
    ["doctor", "أشوفه بعد 5 أيام لو الكحة لسه موجودة."],
  ],
  report: {
    complaint: [["بيكح بقاله أربع أيام، وبالليل أكتر", [2], true]],
    answers: [
      ["فيه سخونية؟", "أول يومين 38 ونص، وامبارح مجتش", [3, 4], true],
      ["بياكل ويشرب؟", "الأكل قليل، بس بيشرب", [5, 6]],
      ["عنده حساسية من أي دوا؟", "آه، البنسلين عمله طفح جلدي السنة اللي فاتت", [7, 8], true],
    ],
    history: [["حساسية من البنسلين", [7, 8], true]],
    findings: [["الصدر نضيف", [9]], ["الزور محتقن شوية", [9]], ["الودان سليمة", [9]]],
    diagnosis: [["دور برد فيروسي", [10]]],
    plan: [["من غير مضاد حيوي", [10]], ["سوايل دافية", [10]], ["Cetal لو سخن فوق 38، كل 6 ساعات لو محتاج بس", [10, 12], true],
      ["يكلموا العيادة على طول لو السخونية رجعت أو نفسه بقى سريع", [12]]],
    tests: [],
  },
  back: { said: "أشوفه بعد 5 أيام لو الكحة لسه موجودة", lines: [14], days: 5 },
};

export const DEMO_TALKS: Record<string, DemoTalk> & { default: DemoTalk } = { default: HEART, pediatrics: CHILD };

/** The written report, pointing at the turns the sample conversation really became. */
export function demoDraft(specialty: string, turnIds: string[], dateIn: (days: number) => string): Draft {
  const { report: r, back } = DEMO_TALKS[specialty] ?? DEMO_TALKS.default;
  // A line that wasn't reached has no turn, and "" is no turn's id: the check drops what cites it.
  const at = (lines: number[]) => (lines.every((n) => turnIds[n - 1]) ? lines.map((n) => turnIds[n - 1]!) : []);
  const line = ([text, lines, bold]: Noted) => ({ text, turns: at(lines), ...(bold && { bold }) });
  return {
    complaint: r.complaint.map(line), history: r.history.map(line), findings: r.findings.map(line),
    diagnosis: r.diagnosis.map(line), plan: r.plan.map(line), tests: r.tests.map(line),
    answers: r.answers.map(([question, ...rest]) => ({ question, ...line(rest) })),
    follow_up: { said: back.said, turns: at(back.lines) }, date: dateIn(back.days),
  };
}
