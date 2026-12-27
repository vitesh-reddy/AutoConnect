import { useEffect, useRef, useState } from 'react';
import { useWorkbench } from '../../context/WorkbenchContext.jsx';
import { hasLostFocus } from '../../lib/focus.js';
import { maxFetchError, sendSettingsError, toSettings } from '../../lib/runSettings.js';
import { FORM_ID } from './SearchForm.jsx';

const PEOPLE_CHOICES = [25, 50, 100];
const NOTICE_MS = 2500;

const problemWith = (runConfig) => maxFetchError(runConfig.maxFetch) || sendSettingsError(runConfig);

/** The numbers of a run. A change counts in this tab at once, and for later visits once it is saved as default. */
export default function RunSettings() {
  const { dbConnected, settings, updateSettings, dailyCount, runConfig, setRunConfig, resetRunConfigToDefaults } =
    useWorkbench();
  const [isSaving, setIsSaving] = useState(false);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const statusRef = useRef(null);
  const noticeTimerRef = useRef(null);
  useEffect(() => () => clearTimeout(noticeTimerRef.current), []);

  const typed = toSettings(runConfig);
  const isChanged = Boolean(settings) && Object.keys(typed).some((key) => typed[key] !== settings[key]);

  // The pressed button disappears, so its focus moves to the notice, unless the user is typing elsewhere by now.
  const showNotice = (text, button) => {
    setNotice(text);
    if (hasLostFocus() || document.activeElement === button) statusRef.current?.focus();
    clearTimeout(noticeTimerRef.current);
    noticeTimerRef.current = setTimeout(() => setNotice(''), NOTICE_MS);
  };

  const handleSave = async ({ currentTarget }) => {
    if (isSaving) return; // The button stays enabled, so that a failed save does not lose the focus.
    setError('');
    setNotice('');
    const problem = problemWith(runConfig);
    if (problem) {
      setError(problem);
      return;
    }

    setIsSaving(true);
    try {
      await updateSettings(typed);
      showNotice('Saved as default.', currentTarget);
    } catch (err) {
      setError(err.message);
    } finally {
      setIsSaving(false);
    }
  };

  const handleUndo = ({ currentTarget }) => {
    setError('');
    resetRunConfigToDefaults();
    showNotice('Changes undone.', currentTarget);
  };

  const runConfigRef = useRef(runConfig);
  runConfigRef.current = runConfig;
  // A number that cannot be used is reported when the focus leaves the numbers, not at the next send.
  const handleBlur = (e) => {
    if (e.currentTarget.contains(e.relatedTarget)) return;
    const check = () => setError(problemWith(runConfigRef.current));
    // A press elsewhere is finished first, or the message would move the pressed button away from under the pointer.
    if (document.querySelector(':active'))
      window.addEventListener('pointerup', () => setTimeout(check), { once: true });
    else check();
  };

  const numberInput = (id, field, min, max, label) => (
    <input
      id={id}
      className="box num"
      type="number"
      form={FORM_ID}
      min={min}
      max={max}
      aria-label={label}
      value={runConfig[field]}
      onChange={(e) => setRunConfig((prev) => ({ ...prev, [field]: e.target.value }))}
    />
  );

  return (
    <section className="panel" aria-labelledby="settings-title">
      <div className="split">
        <h2 id="settings-title">Settings</h2>
        <div className="line" style={{ '--gap': '8px' }}>
          <p ref={statusRef} role="status" tabIndex={-1}>
            {notice}
          </p>
          {isChanged && (
            <>
              <button type="button" className="b small" disabled={!dbConnected} onClick={handleSave}>
                {isSaving ? 'Saving…' : 'Save as default'}
              </button>
              <button type="button" className="b small" onClick={handleUndo}>
                Undo changes
              </button>
            </>
          )}
        </div>
      </div>
      {error && (
        <p className="say bad" role="alert">
          {error}
        </p>
      )}
      <div className="numbers" onBlur={handleBlur}>
        <div className="boxed">
          <label htmlFor="cfg-max-fetch">People to find</label>
          <div className="line">
            {numberInput('cfg-max-fetch', 'maxFetch', 1, 150)}
            <div className="choice either three" role="group" aria-label="Quick choices for people to find">
              {PEOPLE_CHOICES.map((maxFetch) => (
                <button
                  key={maxFetch}
                  type="button"
                  aria-pressed={Number(runConfig.maxFetch) === maxFetch}
                  onClick={() => setRunConfig((prev) => ({ ...prev, maxFetch }))}
                >
                  {maxFetch}
                </button>
              ))}
            </div>
          </div>
          <p className="hint">In one search. The most is 150.</p>
        </div>

        <div className="boxed" role="group" aria-labelledby="cfg-wait">
          <span id="cfg-wait">Wait between invites</span>
          <div className="line">
            {numberInput('cfg-min-delay', 'minDelaySec', 5, 120, 'Shortest wait, in seconds')}
            to
            {numberInput('cfg-max-delay', 'maxDelaySec', 5, 300, 'Longest wait, in seconds')}
            seconds
          </div>
          <p className="hint">A random time between the two, to keep a natural pace.</p>
        </div>

        <div className="boxed">
          <label htmlFor="cfg-daily-limit">Daily invite limit</label>
          <div className="line">
            {numberInput('cfg-daily-limit', 'dailySoftLimit', 1, 200)}
            invites in 24 hours
          </div>
          <p className="hint">{dailyCount.sentLast24h} sent so far. The app asks you before it goes over.</p>
        </div>
      </div>
    </section>
  );
}
