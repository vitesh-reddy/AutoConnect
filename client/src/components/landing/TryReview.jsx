import { useEffect, useState } from 'react';
import { countOf } from '../../lib/runView.js';
import ProfileAvatar from '../people/ProfileAvatar.jsx';

// Invented people.
const PEOPLE = [
  { name: 'Asha Menon', work: 'Product designer', city: 'Bengaluru' },
  { name: 'Tomas Berg', work: 'Design lead', city: 'Stockholm' },
  { name: 'Ruth Adeyemi', work: 'Head of research', city: 'Lagos' },
  { name: 'Kenji Mori', work: 'Recruiter', city: 'Osaka' },
];
const FIRST_CHOICES = ['send', 'send', 'later', ''];
const CHOICES = [
  ['send', 'Send'],
  ['later', 'Later'],
  ['skip', 'Skip'],
];
const STEP_MS = 900;

/** Review in small, to try on the landing page. Nothing leaves this component. */
export default function TryReview({ wait }) {
  const [choices, setChoices] = useState(FIRST_CHOICES);
  const [sent, setSent] = useState(null); // How many have gone out, or null while the visitor is still choosing.
  const chosen = PEOPLE.filter((_, i) => choices[i] === 'send').length;
  const isSending = sent !== null && sent < chosen;
  const isDone = sent !== null && !isSending;

  useEffect(() => {
    if (!isSending) return undefined;
    const timer = setTimeout(() => setSent(sent + 1), STEP_MS);
    return () => clearTimeout(timer);
  }, [isSending, sent]);

  const press = () => {
    if (isSending) return;
    if (isDone) setChoices(FIRST_CHOICES);
    setSent(isDone ? null : 0);
  };

  const stateOf = (i) => {
    if (choices[i] !== 'send') return null;
    const place = choices.slice(0, i).filter((choice) => choice === 'send').length;
    return place < sent ? ['Sent', 'sent'] : ['Waiting', ''];
  };

  return (
    <section className="try" aria-labelledby="try-title">
      <h2 id="try-title">Try it here</h2>
      <p className="hint">These four people are invented, and nothing is sent.</p>
      <ul className="queue" role="list">
        {PEOPLE.map(({ name, work, city }, i) => {
          const state = sent !== null && stateOf(i);
          return (
            <li key={name}>
              <ProfileAvatar name={name} />
              <div className="who">
                <span className="named">{name}</span>
                <span className="under">
                  {work}, {city}
                </span>
              </div>
              {sent === null ? (
                <div className="choice" role="group" aria-label={`Choice for ${name}`}>
                  {CHOICES.map(([value, label]) => (
                    <button
                      key={value}
                      type="button"
                      className={value}
                      aria-pressed={choices[i] === value}
                      onClick={() =>
                        setChoices(choices.map((was, at) => (at === i ? (was === value ? '' : value) : was)))
                      }
                    >
                      {label}
                    </button>
                  ))}
                </div>
              ) : (
                <div>
                  {state && <span className={`chip ${state[1]}`}>{state[0]}</span>}
                  {choices[i] === 'later' && <span className="chip later">Later</span>}
                  {choices[i] === 'skip' && <span className="chip">Skipped</span>}
                </div>
              )}
            </li>
          );
        })}
      </ul>
      <div className="split">
        <p role="status">
          {sent === null && (chosen ? '' : 'Choose Send for at least one person.')}
          {isSending && `Sending ${sent + 1} of ${chosen}…`}
          {isDone && `${countOf(sent, 'invite')} sent. The real app waits ${wait} between two invites.`}
        </p>
        {/* One button from start to end, and never off while sending, so that it does not lose the focus. */}
        <button
          type="button"
          className={`b ${isDone ? '' : 'go'}`}
          disabled={!chosen}
          aria-disabled={isSending}
          onClick={press}
        >
          {isDone ? 'Try again' : isSending ? 'Sending…' : `Send ${countOf(chosen, 'invite')}`}
        </button>
      </div>
    </section>
  );
}
