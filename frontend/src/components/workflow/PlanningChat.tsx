import { useEffect, useRef, useState } from 'react';
import { MessageCircle, Send } from 'lucide-react';
import { generationApi, type ChatTurn } from '../../api/generation';
import { Button } from '../common/Button';

export function PlanningChat({ context, reviewing }: { context: string; reviewing: boolean }) {
  const [turns, setTurns] = useState<ChatTurn[]>([]);
  const [question, setQuestion] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const active = useRef<AbortController | null>(null);
  const log = useRef<HTMLDivElement>(null);
  useEffect(() => () => active.current?.abort(), []);
  useEffect(() => {
    if (log.current) log.current.scrollTop = log.current.scrollHeight;
  }, [turns, busy]);

  async function ask(text: string) {
    const content = text.trim();
    if (!content || active.current) return;
    const controller = new AbortController();
    active.current = controller;
    setError('');
    setBusy(true);
    setQuestion('');
    setTurns([...turns, { role: 'user', content }]);
    try {
      const answer = await generationApi.chat(content, context, turns.slice(-8), controller.signal);
      if (!controller.signal.aborted) setTurns(previous => [...previous, { role: 'assistant', content: answer }]);
    } catch {
      if (!controller.signal.aborted) {
        setTurns(turns);
        setQuestion(content);
        setError('The assistant could not reply. You can send your question again.');
      }
    } finally {
      active.current = null;
      if (!controller.signal.aborted) setBusy(false);
    }
  }

  return (
    <details className="builder-disclosure planner-chat">
      <summary><MessageCircle size={17} aria-hidden="true" /> Ask the planning assistant</summary>
      <div className="chat-body">
        <p>{reviewing ? 'Ask about your tasks, their order, or time estimates.' : 'Ask for help turning your idea into a clear project goal.'}</p>
        {!turns.length && <div className="chat-suggestions">
          {(reviewing ? ['Which tasks can I start first?', 'What could delay this plan?'] : ['Help me write my project goal', 'What details should I include?']).map(text =>
            <button key={text} type="button" className="btn btn-outline btn-sm" onClick={() => ask(text)}>{text}</button>)}
        </div>}
        <div className="chat-log" role="log" aria-label="Planning conversation" ref={log}>
          {turns.map((turn, index) => <div key={index}><strong>{turn.role === 'user' ? 'You' : 'Assistant'}</strong><p>{turn.content}</p></div>)}
        </div>
        {busy && <p role="status">Thinking about your plan…</p>}
        {error && <p role="alert">{error}</p>}
        <form onSubmit={event => { event.preventDefault(); void ask(question); }}>
          <label htmlFor="planner-question" className="form-label">Your question</label>
          <div className="chat-compose">
            <input id="planner-question" className="form-input" maxLength={1000} value={question} disabled={busy} onChange={event => setQuestion(event.target.value)} />
            <Button type="submit" disabled={busy || !question.trim()} leftIcon={<Send size={16} />}>Send</Button>
          </div>
        </form>
      </div>
    </details>
  );
}
