import React, { useState, useEffect } from 'react';
import { supabase } from './supabaseClient';

export default function App() {
  // Application Session States
  const [user, setUser] = useState(null);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [authMode, setAuthMode] = useState('login');
  const [authError, setAuthError] = useState('');

  // Persistent State Initializers: Read directly from hard drive on startup
  const [questions, setQuestions] = useState(() => {
    const saved = localStorage.getItem('quiz_shuffled_pool');
    return saved ? JSON.parse(saved) : [];
  });

  const [selectedAnswers, setSelectedAnswers] = useState(() => {
    const saved = localStorage.getItem('quiz_selected_answers');
    return saved ? JSON.parse(saved) : {};
  });

  const [confirmedQuestions, setConfirmedQuestions] = useState(() => {
    const saved = localStorage.getItem('quiz_confirmed_questions');
    return saved ? JSON.parse(saved) : {};
  });

  const [loading, setLoading] = useState(true);
  const [examSubmitted, setExamSubmitted] = useState(() => {
    return localStorage.getItem('quiz_exam_submitted') === 'true';
  });
  const [finalScore, setFinalScore] = useState(() => {
    const saved = localStorage.getItem('quiz_final_score');
    return saved ? parseInt(saved, 10) : 0;
  });

  // =========================================================
  // AUTOMATIC BACKGROUND PERSISTENCE MONITORS
  // =========================================================
  useEffect(() => {
    localStorage.setItem('quiz_selected_answers', JSON.stringify(selectedAnswers));
  }, [selectedAnswers]);

  useEffect(() => {
    localStorage.setItem('quiz_confirmed_questions', JSON.stringify(confirmedQuestions));
  }, [confirmedQuestions]);

  useEffect(() => {
    localStorage.setItem('quiz_shuffled_pool', JSON.stringify(questions));
  }, [questions]);

  // Synchronize authentication listeners
  useEffect(() => {
    supabase.auth.getSession().then(({ data: { session } }) => {
      setUser(session?.user ?? null);
    });

    const { data: { subscription } } = supabase.auth.onAuthStateChange((_event, session) => {
      setUser(session?.user ?? null);
    });

    return () => subscription.unsubscribe();
  }, []);

  useEffect(() => {
    if (user) {
      loadQuizSheet();
    }
  }, [user]);

  // Secure Database Retrieval Operations
  async function loadQuizSheet() {
    try {
      setLoading(true);
      
      // If a saved question layout order already exists on disk, skip network shuffle completely
      if (questions.length > 0) {
        console.log("📦 Hydrating active question pool directly from disk cache.");
        return;
      }

      const { data, error } = await supabase.from('quiz_questions').select('*');
      
      if (error) {
        console.error("Database connection failure:", error);
      } else if (data) {
        // Fisher-Yates Randomization Shuffle Engine
        let shuffledPool = [...data];
        for (let i = shuffledPool.length - 1; i > 0; i--) {
          const j = Math.floor(Math.random() * (i + 1));
          [shuffledPool[i], shuffledPool[j]] = [shuffledPool[j], shuffledPool[i]];
        }
        const initialSlice = shuffledPool.slice(0, 100);
        setQuestions(initialSlice);
      }
    } catch (err) {
      console.error("Critical execution mapping failure:", err);
    } finally {
      setLoading(false);
    }
  }

  // Clear tracking data cache to allow fresh exam generation
  function handleClearCacheAndReset() {
    localStorage.removeItem('quiz_shuffled_pool');
    localStorage.removeItem('quiz_selected_answers');
    localStorage.removeItem('quiz_confirmed_questions');
    localStorage.removeItem('quiz_exam_submitted');
    localStorage.removeItem('quiz_final_score');
    
    setQuestions([]);
    setSelectedAnswers({});
    setConfirmedQuestions({});
    setExamSubmitted(false);
    setFinalScore(0);
    
    window.location.reload();
  }

  // Fault-Tolerant Matcher
  function isOptionCorrect(q, optionText, optionLabel) {
    const answerField = q.correct_answer || q.correct_answers || q.answer || q.answers || q.correct;
    if (!answerField) return false;

    const cleanText = String(optionText).trim().toLowerCase();
    const cleanLabel = String(optionLabel).trim().toLowerCase();

    const checkMatch = (val) => {
      const cleanVal = String(val).replace(/['"\[\]]/g, '').trim().toLowerCase();
      return cleanVal === cleanText || cleanVal === cleanLabel;
    };

    if (Array.isArray(answerField)) {
      return answerField.some(checkMatch);
    }

    try {
      const parsed = JSON.parse(answerField);
      if (Array.isArray(parsed)) return parsed.some(checkMatch);
    } catch (e) {}

    if (typeof answerField === 'string') {
      return answerField.split(',').some(checkMatch);
    }

    return checkMatch(answerField);
  }

  async function handleAuth(e) {
    e.preventDefault();
    setAuthError('');
    if (authMode === 'signup') {
      const { error } = await supabase.auth.signUp({ email, password });
      if (error) setAuthError(error.message);
      else alert("Registration completed! Please check your verification channels.");
    } else {
      const { error } = await supabase.auth.signInWithPassword({ email, password });
      if (error) setAuthError(error.message);
    }
  }

  function handleSelectOption(questionKey, optionText) {
    if (examSubmitted || confirmedQuestions[questionKey]) return;

    setSelectedAnswers(prev => {
      const currentSelections = prev[questionKey] || [];
      if (currentSelections.includes(optionText)) {
        return { ...prev, [questionKey]: currentSelections.filter(item => item !== optionText) };
      } else {
        return { ...prev, [questionKey]: [...currentSelections, optionText] };
      }
    });
  }

  function handleConfirmQuestion(questionKey) {
    setConfirmedQuestions(prev => ({ ...prev, [questionKey]: true }));
  }

  async function handleSubmitExam() {
    let scoreTally = 0;
    const finalAutoConfirmMap = { ...confirmedQuestions };

    questions.forEach((q, index) => {
      const qKey = `q-${index}`; 
      const userSelections = selectedAnswers[qKey] || [];
      
      const totalOptions = q.options || [];
      const correctOptions = totalOptions.filter((opt, optIdx) => {
        const isObj = typeof opt === 'object' && opt !== null;
        const txt = isObj ? opt.text : opt;
        const lbl = isObj && opt.id ? opt.id : String.fromCharCode(65 + optIdx);
        return isOptionCorrect(q, txt, lbl);
      }).map(opt => typeof opt === 'object' && opt !== null ? opt.text : opt);

      const matchAllCorrect = correctOptions.every(opt => userSelections.includes(opt));
      const noWrongSelections = userSelections.every(opt => correctOptions.includes(opt));

      if (matchAllCorrect && noWrongSelections && correctOptions.length > 0) {
        scoreTally++;
      }
      
      finalAutoConfirmMap[qKey] = true;
    });

    setConfirmedQuestions(finalAutoConfirmMap);
    setFinalScore(scoreTally);
    setExamSubmitted(true);

    localStorage.setItem('quiz_exam_submitted', 'true');
    localStorage.setItem('quiz_final_score', String(scoreTally));

    // Save history performance telemetry package to Supabase user_performance table
    const totalQuestions = questions.length;
    const percentageScore = totalQuestions > 0 ? ((scoreTally / totalQuestions) * 100).toFixed(2) : 0;

    const { error } = await supabase.from('user_performance').insert([
      {
        user_id: user.id,
        score: scoreTally,
        total_questions: totalQuestions,
        percentage: parseFloat(percentageScore)
      }
    ]);

    if (error) console.error("Could not write record to user_performance table:", error);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  if (!user) {
    return (
      <div className="min-h-screen bg-slate-900 flex items-center justify-center p-4">
        <div className="w-full max-w-md bg-slate-800 rounded-2xl shadow-xl border border-slate-700 p-8">
          <h2 className="text-3xl font-extrabold text-white text-center mb-2">🧠 Quiz Master</h2>
          <p className="text-slate-400 text-center mb-6">{authMode === 'login' ? 'Sign in to start your review' : 'Create a fresh account'}</p>
          <form onSubmit={handleAuth} className="space-y-4">
            <input type="email" placeholder="Email Address" value={email} onChange={e => setEmail(e.target.value)} required className="w-full p-3 rounded-lg bg-slate-900 border border-slate-700 text-white focus:outline-none focus:border-indigo-500" />
            <input type="password" placeholder="Password" value={password} onChange={e => setPassword(e.target.value)} required className="w-full p-3 rounded-lg bg-slate-900 border border-slate-700 text-white focus:outline-none focus:border-indigo-500" />
            <button type="submit" className="w-full py-3 rounded-lg bg-indigo-600 text-white font-bold hover:bg-indigo-700 transition">
              {authMode === 'login' ? 'Sign In' : 'Register Account'}
            </button>
          </form>
          {authError && <p className="text-red-400 text-sm mt-3 text-center">{authError}</p>}
          <div className="text-center mt-6">
            <button onClick={() => setAuthMode(authMode === 'login' ? 'signup' : 'login')} className="text-sm text-indigo-400 hover:underline">
              {authMode === 'login' ? "New here? Create an account" : "Already have an account? Log In"}
            </button>
          </div>
        </div>
      </div>
    );
  }

  if (loading && questions.length === 0) {
    return (
      <div className="min-h-screen bg-slate-950 flex items-center justify-center">
        <p className="text-xl text-indigo-400 font-semibold animate-pulse">Loading your 100-Question Live Exam Sheet...</p>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100 p-4 md:p-8">
      <div className="w-full space-y-8">
        
        {/* Workspace banner navigation row */}
        <div className="flex flex-col md:flex-row md:justify-between md:items-center bg-slate-900 border border-slate-800 p-6 rounded-2xl gap-4">
          <div>
            <h1 className="text-2xl font-bold text-white">📋 Exam 1 Reviewer for ML4T - Gatech</h1>
            <p className="text-sm text-slate-400">User Session: {user.email}</p>
          </div>
          <div className="flex gap-3">
            <button onClick={handleClearCacheAndReset} className="px-4 py-2 bg-slate-800 hover:bg-slate-700 text-slate-300 text-sm rounded-lg border border-slate-700 transition">Reset Exam Pool</button>
            <button onClick={() => { localStorage.clear(); supabase.auth.signOut(); }} className="px-4 py-2 bg-slate-800 hover:bg-red-900 text-slate-300 hover:text-white text-sm rounded-lg border border-slate-700 transition">Log Out</button>
          </div>
        </div>

        {/* Core evaluation summary module */}
        {examSubmitted && (
          <div className="bg-gradient-to-r from-emerald-600 to-teal-700 border border-emerald-500 p-8 rounded-2xl text-center shadow-lg">
            <h2 className="text-4xl font-black text-white">Exam Finished!</h2>
            <p className="text-xl mt-2 font-medium">Evaluated Tally Score: <span className="text-3xl font-black text-yellow-300">{finalScore}</span> / {questions.length}</p>
            <p className="text-lg text-emerald-100">Efficiency Index: {((finalScore / questions.length) * 100).toFixed(1)}%</p>
            <button onClick={handleClearCacheAndReset} className="mt-4 px-6 py-2 bg-white text-emerald-900 font-bold rounded-lg shadow hover:bg-slate-100 transition">Regenerate Randomized Test Layout ➔</button>
          </div>
        )}

        {/* Render Questions */}
        <div className="space-y-6">
          {questions.map((q, index) => {
            const qKey = `q-${index}`;
            const userSelections = selectedAnswers[qKey] || [];
            const isConfirmed = confirmedQuestions[qKey] || examSubmitted;

            return (
              <div key={qKey} className="bg-slate-900 border border-slate-800 rounded-2xl p-6 shadow-sm space-y-4">
                <div className="flex justify-between items-center text-xs font-bold tracking-wide uppercase text-indigo-400">
                  <span>Question {index + 1} of {questions.length} (Select All That Apply)</span>
                  <div className="flex gap-2">
                    <span className="px-2 py-0.5 rounded bg-slate-800 text-slate-400">{q.category || q.topic_name || "General"}</span>
                    <span className="px-2 py-0.5 rounded bg-slate-800 text-slate-400">{q.difficulty || q.question_id || "Standard"}</span>
                  </div>
                </div>
                
                <h3 className="text-lg font-medium text-slate-100">{q.question_text}</h3>

                {/* Multiple Choice Execution Elements Grid */}
                <div className="grid grid-cols-1 gap-2.5">
                  {q.options?.map((option, optIdx) => {
                    const isObject = typeof option === 'object' && option !== null;
                    const optionText = isObject ? option.text : option;
                    const optionKey = isObject ? option.id : option;
                    const optionLabel = isObject && option.id ? option.id : String.fromCharCode(65 + optIdx);

                    const isSelected = userSelections.includes(optionText);
                    const isCorrect = isOptionCorrect(q, optionText, optionLabel);

                    let btnStyle = "w-full text-left p-3.5 rounded-xl border border-slate-800 bg-slate-950 text-slate-300 hover:bg-slate-800 transition font-medium flex justify-between items-center";
                    
                    if (isSelected && !isConfirmed) {
                      btnStyle = "w-full text-left p-3.5 rounded-xl border-indigo-500 bg-indigo-950 text-indigo-200 font-bold ring-2 ring-indigo-500 flex justify-between items-center";
                    }

                    if (isConfirmed) {
                      if (isCorrect) {
                        btnStyle = "w-full text-left p-3.5 rounded-xl border-emerald-500 bg-emerald-950 text-emerald-200 font-bold flex justify-between items-center";
                      } else if (isSelected && !isCorrect) {
                        btnStyle = "w-full text-left p-3.5 rounded-xl border-red-500 bg-red-950 text-red-200 font-bold flex justify-between items-center";
                      }
                    }

                    return (
                      <button 
                        key={optionKey || optionLabel} 
                        disabled={isConfirmed} 
                        onClick={() => handleSelectOption(qKey, optionText)} 
                        className={btnStyle}
                      >
                        <span className="pr-4"><span className="text-indigo-400 font-bold mr-2">{optionLabel}.</span>{optionText}</span>
                        <div className={`w-5 h-5 rounded flex items-center justify-center border flex-shrink-0 ${isSelected ? 'bg-indigo-600 border-indigo-500 text-white' : 'border-slate-700 bg-slate-900'}`}>
                          {isSelected && "✓"}
                        </div>
                      </button>
                    );
                  })}
                </div>

                {/* Confirm option selection task node container */}
                {!isConfirmed && (
                  <div className="pt-2 flex justify-end">
                    <button 
                      onClick={() => handleConfirmQuestion(qKey)}
                      disabled={userSelections.length === 0}
                      className="px-5 py-2 rounded-lg bg-slate-800 hover:bg-indigo-600 border border-slate-700 text-sm font-bold text-slate-300 hover:text-white transition disabled:opacity-40 disabled:cursor-not-allowed"
                    >
                      Confirm Choices ✓
                    </button>
                  </div>
                )}

                {/* Explanations Dashboard Dropdowns */}
                {isConfirmed && (
                  <div className="p-4 bg-slate-950 border border-slate-800 rounded-xl space-y-2 mt-4">
                    <h4 className="text-sm font-bold text-indigo-400">💡 Performance Analysis Rationale:</h4>
                    <p className="text-slate-300 text-sm leading-relaxed">{q.explanation || "No clarification data details provided for this query node."}</p>
                    {(q.source_reading || q.source_section) && (
                      <div className="pt-2 border-t border-slate-800 flex flex-wrap gap-x-4 text-xs font-semibold text-slate-400">
                        {q.source_reading && <span>Source: <span className="text-indigo-300">{q.source_reading}</span></span>}
                        {q.source_section && <span>Section: <span className="text-indigo-300">{q.source_section}</span></span>}
                      </div>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>

        {/* Global submission triggers */}
        {!examSubmitted && (
          <div className="pt-4 pb-12">
            <button onClick={handleSubmitExam} disabled={Object.keys(selectedAnswers).length === 0} className="w-full py-4 bg-indigo-600 disabled:bg-slate-800 text-white disabled:text-slate-500 font-black tracking-wide text-lg rounded-2xl shadow-xl hover:bg-indigo-700 disabled:cursor-not-allowed transition">
              🚀 SUBMIT COMPLETED EXAM METRICS ({Object.keys(selectedAnswers).length} / {questions.length} Fields Answered)
            </button>
          </div>
        )}
      </div>
    </div>
  );
}