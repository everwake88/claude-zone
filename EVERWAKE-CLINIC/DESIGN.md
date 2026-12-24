# Design

**The idea: an appointment book.** A clinic's day is a page of lines, and a taken line is crossed out.
Booked times on the patient's page and cancelled lines on the desk are struck through, not greyed into
pills. Free times are open boxes you can press.

- **Type:** IBM Plex Sans Arabic for everything (Latin from Plex Sans). Sizes 14 to 34, body 16 to 17.
  Numbers a patient reads are Arabic digits; phone numbers and codes on the desk are Latin.
- **Colour:** `src/app/globals.css` holds every token. Navy is the ground and the ink. Gold is for the one main
  action on a screen, and for "now". Green, amber and red only ever mean confirmed, waiting, problem.
- **Messages:** what was sent is quoted on the grey page colour inside a white line of the book, with its fate beside
  it: a word, and red only when it did not arrive. In test mode the message's own buttons work, so the desk can play
  the patient. A waitlist offer uses the navy card of a confirmed booking, because it is about to become one.
- **Conversations:** the patient's words are on the grey page colour and the clinic's on pale navy, the assistant's named above
  them. The list says how long someone has been waiting before it says anything else; amber turns red with time or a complaint.
  Why the assistant stopped is a band at the top of the conversation, not a badge. Channels are one-colour line icons, never
  the brands' colours. Test mode shows «كأني المريض» and «رد من العيادة», so nobody mistakes one for the other.
- **The line:** a doctor's day as a page of the same book. Who is inside is on the navy band with the one gold button, named after the patient it
  calls. Bold means here, grey means not yet. The time beside a name is when they will probably go in, and the booked one is under it only if it
  differs. On the patient's page the card turns from a ticket into the line itself: one dot per person ahead, and them in gold.
- **The consultation:** the file on one side, the talk on the other, like the folder and the notepad on a doctor's desk. The talk is set as a play:
  who speaks in a narrow column, the patient's lines in full ink because they are what the doctor is listening for. Grey words are not settled
  yet. Gold is on one button at a time: the microphone until it is on, then ending the visit, then saving. The report is read as text and becomes a
  field where it is touched; «من الكلام» lights up the lines it came from. The doctor's name lies across the page, faint enough to read through.
- **The lab:** the board is a rack. A column is where the tubes are now, and a card is a patient, not a tube: the name first, then the tests, then when it is
  due. Late is the only red on the board. On a phone the columns become one list with the stages as chips above it. An order's page has one gold button, always the next step.
  Numbers are typed down the column with Enter, and high or low is written as a word beside the number, never by colour alone.
- **What the lab prints:** a label carries a name, an age, a code in large Latin digits and a QR of that code. The sheet is black on white with thin lines, like the paper
  a patient already knows.
- **The patient's result:** the same white sheet on their phone, in Arabic digits. It says what was measured, the lab's normal range and «أعلى من الطبيعي» or «أقل من الطبيعي», and
  sends every question to the doctor. It never says what a number means.
- **The follow-up:** the time being kept is a white sheet above the day, with the one gold button. The struck-through times under it are the same book as any booking.
  The page says which day the doctor set and never why.
- **The owner's numbers:** a page to read in half a minute. Four numbers as plain type, each with the period before in words, then a chart of the days, then tables. Bars have one
  colour of their own (`--color-data`), used for nothing else; those who didn't come are the red of a problem. Every bar has its value on hover and on
  focus, and the same numbers are in a table. A percentage never stands beside a count: in Arabic digits the two run together. Nothing on it names a patient.
- **Uploading the clinic's file:** what is going to change is shown the way the book shows everything: the old value struck through, the new one beside it, a green «جديد» or a red «هيتشال» in words.
  Problems name the page and the line as Excel does. Saving is the one gold button, and it is not there while anything is wrong.
- **A day off:** the closed day stays in the book with its bookings, and says who still needs another time. On the patient's page it is simply a day without times.
- **A first day:** an empty screen says what will appear there and gives the one step that fills it. No rows of zeros.
- **The phone as microphone:** a dark page that can lie on a desk between two people without shining at them, with one state in large words and one button.
- **Shape:** flat white sheets on a cool grey page. No shadows except under the search box, no gradients,
  no coloured side stripes, no small caps labels above headings.
- **Direction:** right to left everywhere, with logical properties (`ps-`, `ms-`, `start`). Phone numbers, emails
  and codes are `dir="ltr"`.
- **Touch:** 44px targets on patient pages; 36px is allowed inside desk rows.
- **Motion:** press feedback and the chevron only. The confirmation card arrives once. All of it respects
  reduced motion.
- **Words:** warm Egyptian Arabic, short. Say what happened and what to do next. Never medical advice, and no
  heavy talk of security or monitoring.
