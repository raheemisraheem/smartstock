import { useState } from "react";
import { ArrowLeft, ArrowRight, Boxes, Eye, EyeOff, Moon, ShieldCheck, Sun } from "lucide-react";
import { Link } from "react-router-dom";
import { Button, TextInput } from "../components/ui";
import { useAuth } from "../contexts/useAuth";
import { useTheme } from "../contexts/useTheme";
import { useToast } from "../contexts/useToast";

function getErrorMessage(error) {
  if (error.response?.data?.error?.message) return error.response.data.error.message;
  if (error.code === "ERR_NETWORK") return "Could not reach SmartStock. Check that the API server is running.";
  return "We couldn't sign you in. Please try again.";
}

export function LoginPage() {
  const { login } = useAuth();
  const { theme, toggleTheme } = useTheme();
  const { notify } = useToast();
  const [values, setValues] = useState({ email: "", password: "" });
  const [organizations, setOrganizations] = useState([]);
  const [selectionMode, setSelectionMode] = useState(false);
  const [passwordVisible, setPasswordVisible] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  function updateValue(event) {
    setValues((current) => ({ ...current, [event.target.name]: event.target.value }));
    setError("");
  }

  async function submit(event, orgId) {
    event.preventDefault();
    setLoading(true);
    setError("");
    try {
      const result = await login({ ...values, ...(orgId ? { orgId } : {}) });
      if (result.requiresOrganizationSelection) {
        setOrganizations(result.organizations);
        setSelectionMode(true);
        return;
      }
      notify("Welcome back");
    } catch (requestError) {
      setError(getErrorMessage(requestError));
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="auth-page">
      <header className="auth-topbar">
        <Link className="brand" to="/" aria-label="SmartStock">
          <span className="brand__mark"><Boxes size={19} strokeWidth={2.2} /></span>
          <span className="brand__name">smart<span>stock</span></span>
        </Link>
        <button type="button" className="icon-button" onClick={toggleTheme} aria-label={`Switch to ${theme === "light" ? "dark" : "light"} mode`}>
          {theme === "light" ? <Moon size={18} /> : <Sun size={18} />}
        </button>
      </header>
      <main className="auth-layout">
        <section className="auth-aside">
          <div className="auth-aside__content">
            <div className="auth-aside__eyebrow"><span /> INVENTORY, IN FOCUS</div>
            <h1>A clearer view of your business starts here.</h1>
            <p>Bring your team and shop operations together in one thoughtfully simple workspace.</p>
            <div className="auth-aside__note">
              <ShieldCheck size={18} />
              <span>Your account is protected with secure, HttpOnly sessions.</span>
            </div>
          </div>
          <div className="auth-aside__bottom"><span>SMARTER STOCK. BETTER BUSINESS.</span><span>© 2026 SmartStock</span></div>
        </section>
        <section className="auth-form-side">
          <div className="auth-form-card">
            {selectionMode ? (
              <>
                <button type="button" className="back-link" onClick={() => setSelectionMode(false)}>
                  <ArrowLeft size={16} /> Back to sign in
                </button>
                <p className="eyebrow">CHOOSE WORKSPACE</p>
                <h2>Select an organization</h2>
                <p className="auth-form-card__intro">Your account is connected to multiple shops. Choose one to continue.</p>
                <div className="org-choice-list">
                  {organizations.map((organization) => (
                    <button
                      type="button"
                      className="org-choice"
                      key={organization.id}
                      disabled={loading}
                      onClick={(event) => submit(event, organization.id)}
                    >
                      <span className="org-choice__mark">{organization.shopName.slice(0, 1).toUpperCase()}</span>
                      <span className="org-choice__details"><strong>{organization.shopName}</strong><small>{organization.role}</small></span>
                      {loading ? <span className="org-choice__loading">Signing in…</span> : <ArrowRight size={17} />}
                    </button>
                  ))}
                </div>
                {error ? <p className="form-alert" role="alert">{error}</p> : null}
              </>
            ) : (
              <>
                <p className="eyebrow">WELCOME BACK</p>
                <h2>Sign in to your account</h2>
                <p className="auth-form-card__intro">Pick up where you left off in your workspace.</p>
                <form className="auth-form" onSubmit={(event) => submit(event)}>
                  <TextInput
                    id="login-email"
                    label="Email address"
                    name="email"
                    type="email"
                    autoComplete="email"
                    placeholder="you@company.com"
                    value={values.email}
                    onChange={updateValue}
                    required
                  />
                  <label className="field" htmlFor="login-password">
                    <span className="field__label">Password</span>
                    <span className="password-input">
                      <input
                        className="field__input"
                        id="login-password"
                        name="password"
                        type={passwordVisible ? "text" : "password"}
                        autoComplete="current-password"
                        placeholder="Enter your password"
                        value={values.password}
                        onChange={updateValue}
                        required
                      />
                      <button type="button" className="password-input__toggle" onClick={() => setPasswordVisible((visible) => !visible)} aria-label={passwordVisible ? "Hide password" : "Show password"}>
                        {passwordVisible ? <EyeOff size={17} /> : <Eye size={17} />}
                      </button>
                    </span>
                  </label>
                  {error ? <p className="form-alert" role="alert">{error}</p> : null}
                  <Button type="submit" className="auth-submit" loading={loading}>
                    Sign in <ArrowRight size={17} />
                  </Button>
                </form>
                <p className="auth-switch">New to SmartStock? <Link to="/register">Create an account</Link></p>
              </>
            )}
          </div>
          <p className="auth-legal">SmartStock keeps access tokens in memory and uses secure, HttpOnly refresh cookies.</p>
        </section>
      </main>
    </div>
  );
}
