import { useState } from "react";
import { ArrowRight, Boxes, Eye, EyeOff, Moon, ShieldCheck, Sun } from "lucide-react";
import { Link } from "react-router-dom";
import { Button, TextInput } from "../components/ui";
import { useAuth } from "../contexts/useAuth";
import { useTheme } from "../contexts/useTheme";
import { useToast } from "../contexts/useToast";

function getErrorMessage(error) {
  if (error.response?.data?.error?.message) return error.response.data.error.message;
  if (error.code === "ERR_NETWORK") return "Could not reach SmartStock. Check that the API server is running.";
  return "We couldn't create your account. Please try again.";
}

export function RegisterPage() {
  const { register } = useAuth();
  const { theme, toggleTheme } = useTheme();
  const { notify } = useToast();
  const [values, setValues] = useState({
    shopName: "",
    name: "",
    email: "",
    password: "",
  });
  const [passwordVisible, setPasswordVisible] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  function updateValue(event) {
    setValues((current) => ({ ...current, [event.target.name]: event.target.value }));
    setError("");
  }

  async function submit(event) {
    event.preventDefault();
    setLoading(true);
    setError("");
    try {
      await register(values);
      notify("Your shop workspace is ready");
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
      <main className="auth-layout auth-layout--register">
        <section className="auth-aside">
          <div className="auth-aside__content">
            <div className="auth-aside__eyebrow"><span /> YOUR SHOP, ORGANIZED</div>
            <h1>Make room for the work that matters.</h1>
            <p>Create a secure workspace for your shop. Your team and organization stay separate from every other business.</p>
            <div className="auth-aside__note"><ShieldCheck size={18} /><span>New workspaces start on the free plan. No payment details needed.</span></div>
          </div>
          <div className="auth-aside__bottom"><span>SMARTER STOCK. BETTER BUSINESS.</span><span>© 2026 SmartStock</span></div>
        </section>
        <section className="auth-form-side">
          <div className="auth-form-card auth-form-card--register">
            <p className="eyebrow">GET STARTED</p>
            <h2>Create your workspace</h2>
            <p className="auth-form-card__intro">Tell us a little about you and your shop.</p>
            <form className="auth-form" onSubmit={submit}>
              <TextInput
                id="register-shop"
                label="Shop name"
                name="shopName"
                autoComplete="organization"
                placeholder="e.g. Northside Market"
                value={values.shopName}
                onChange={updateValue}
                minLength={2}
                maxLength={120}
                required
              />
              <TextInput
                id="register-name"
                label="Your name"
                name="name"
                autoComplete="name"
                placeholder="e.g. Alex Morgan"
                value={values.name}
                onChange={updateValue}
                minLength={2}
                maxLength={100}
                required
              />
              <TextInput
                id="register-email"
                label="Work email"
                name="email"
                type="email"
                autoComplete="email"
                placeholder="you@company.com"
                value={values.email}
                onChange={updateValue}
                maxLength={254}
                required
              />
              <label className="field" htmlFor="register-password">
                <span className="field__label">Password</span>
                <span className="password-input">
                  <input
                    className="field__input"
                    id="register-password"
                    name="password"
                    type={passwordVisible ? "text" : "password"}
                    autoComplete="new-password"
                    placeholder="At least 8 characters"
                    value={values.password}
                    onChange={updateValue}
                    minLength={8}
                    maxLength={128}
                    required
                  />
                  <button type="button" className="password-input__toggle" onClick={() => setPasswordVisible((visible) => !visible)} aria-label={passwordVisible ? "Hide password" : "Show password"}>
                    {passwordVisible ? <EyeOff size={17} /> : <Eye size={17} />}
                  </button>
                </span>
              </label>
              {error ? <p className="form-alert" role="alert">{error}</p> : null}
              <Button type="submit" className="auth-submit" loading={loading}>
                Create workspace <ArrowRight size={17} />
              </Button>
            </form>
            <p className="auth-switch">Already have an account? <Link to="/login">Sign in</Link></p>
          </div>
          <p className="auth-legal">Your information is used to create your SmartStock account and shop workspace.</p>
        </section>
      </main>
    </div>
  );
}
