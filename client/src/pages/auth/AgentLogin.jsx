// src/pages/auth/AgentLogin.jsx
// Redesigned to match the admin Login.jsx layout — dark carousel left, form right.
import React, { useState } from "react";
import { useNavigate } from "react-router-dom";
import Head from "@/layout/head/Head";
import './login.css'; // Shared with admin login — same CSS

import {
  Block,
  BlockContent,
  BlockHead,
  BlockTitle,
  Button,
  Icon,
  PreviewCard,
} from "@/components/Component";
import { Form, Spinner, Alert } from "reactstrap";
import { useForm } from "react-hook-form";
import { Link } from "react-router-dom";

const AgentLogin = () => {
  const [loading, setLoading] = useState(false);
  const [passState, setPassState] = useState(false);
  const [errorVal, setErrorVal] = useState("");
  const [currentSlide, setCurrentSlide] = useState(0);
  const navigate = useNavigate();

  const {
    register,
    handleSubmit,
    formState: { errors: formErrors },
  } = useForm();

  // [Hydrogen 4] Original: const API = import.meta.env.VITE_BACKEND_URL || "https://byocdialer.nksny.com";
  const API = import.meta.env.VITE_BACKEND_URL || '';

  // Same carousel data style as admin login
  const carouselData = [
    {
      title: "Welcome, Agent!",
      subtitle: "Sign in to your agent dashboard and start connecting with customers.",
      features: ["Live Call Queue", "Contact Details", "Real-Time Status"],
    },
    {
      title: "Outbound Campaigns",
      subtitle: "Your campaign assignments and call scripts are ready when you are.",
      features: ["Campaign Scripts", "Auto Dialing", "Call Disposition"],
    },
    {
      title: "Performance Insights",
      subtitle: "Track your connect rate, talk time, and outcomes in real time.",
      features: ["Live Stats", "Call History", "Performance Metrics"],
    },
  ];

  // Auto-rotate carousel
  React.useEffect(() => {
    const interval = setInterval(() => {
      setCurrentSlide((prev) => (prev + 1) % carouselData.length);
    }, 4000);
    return () => clearInterval(interval);
  }, [carouselData.length]);

  const onFormSubmit = async (formData) => {
    setLoading(true);
    setErrorVal("");

    try {
      const response = await fetch(`${API}/api/agents/login`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          email: formData.email,
          password: formData.passcode,
        }),
      });

      const data = await response.json();

      if (!response.ok) {
        throw new Error(data.message || `Login failed (${response.status})`);
      }

      if (data.token) {
        // Store token and agent user info consistently with the rest of the app
        localStorage.setItem("token", data.token);
        localStorage.setItem("user", JSON.stringify({
          _id: data._id,
          firstName: data.firstName,
          lastName: data.lastName,
          email: data.email,
          role: "agent",
          tenantId: data.tenantId,
        }));
        setLoading(false);
        navigate("/dashboard"); // Agent goes to dashboard (same as admin, with restricted tabs)
      } else {
        throw new Error(data.message || "Login succeeded but no token received.");
      }
    } catch (err) {
      setLoading(false);
      setErrorVal(err.message || "An unknown error occurred. Please try again.");
    }
  };

  return (
    <>
      <Head title="Agent Login" />

      <div className="login-main-container">
        <div className="login-content-wrapper">

          {/* Left — identical carousel to admin login */}
          <div className="login-carousel-container">
            <div className="image-carousel">
              <div className={`carousel-slide ${currentSlide === 0 ? "active" : ""}`} />
              <div className={`carousel-slide ${currentSlide === 1 ? "active" : ""}`} />
              <div className={`carousel-slide ${currentSlide === 2 ? "active" : ""}`} />
            </div>
            <div className="carousel-decoration" />
            <div className="carousel-decoration" />

            <div className="carousel-content">
              <h1 className="carousel-title">{carouselData[currentSlide].title}</h1>
              <p className="carousel-subtitle">{carouselData[currentSlide].subtitle}</p>
              <ul className="carousel-features">
                {carouselData[currentSlide].features.map((f, i) => (
                  <li key={i}>{f}</li>
                ))}
              </ul>
            </div>

            <div className="carousel-indicators">
              {carouselData.map((_, i) => (
                <button
                  key={i}
                  className={`carousel-indicator ${currentSlide === i ? "active" : ""}`}
                  onClick={() => setCurrentSlide(i)}
                />
              ))}
            </div>
          </div>

          {/* Right — Login form */}
          <div className="login-form-container">
            <Block className="nk-block-middle nk-auth-body wide-xs">

              <PreviewCard className="card-bordered" bodyClass="card-inner-lg">
                <BlockHead>
                  <BlockContent>
                    <BlockTitle tag="h4">Agent Sign-In</BlockTitle>
                    <p style={{ fontSize: 13, color: '#718096', marginTop: 4 }}>
                      Admin login? <Link to="/auth-login" style={{ color: '#6C63FF' }}>Click here</Link>
                    </p>
                  </BlockContent>
                </BlockHead>

                {errorVal && (
                  <div className="mb-3">
                    <Alert color="danger" className="alert-icon">
                      <Icon name="alert-circle" /> {errorVal}
                    </Alert>
                  </div>
                )}

                <Form className="is-alter" onSubmit={handleSubmit(onFormSubmit)}>
                  {/* Email */}
                  <div className="form-group">
                    <div className="form-label-group">
                      <label className="form-label" htmlFor="agent-email">Email</label>
                    </div>
                    <div className="form-control-wrap">
                      <input
                        type="text"
                        id="agent-email"
                        {...register("email", {
                          required: "Email is required",
                          pattern: { value: /^\S+@\S+$/i, message: "Invalid email address" },
                        })}
                        placeholder="Enter your agent email"
                        className={`form-control-lg form-control ${formErrors.email ? "is-invalid" : ""}`}
                      />
                      {formErrors.email && <span className="invalid">{formErrors.email.message}</span>}
                    </div>
                  </div>

                  {/* Password */}
                  <div className="form-group">
                    <div className="form-label-group">
                      <label className="form-label" htmlFor="agent-password">Password</label>
                    </div>
                    <div className="form-control-wrap">
                      <a
                        href="#toggle-pw"
                        onClick={(ev) => { ev.preventDefault(); setPassState(!passState); }}
                        className={`form-icon lg form-icon-right passcode-switch ${passState ? "is-hidden" : "is-shown"}`}
                      >
                        <Icon name="eye" className="passcode-icon icon-show" />
                        <Icon name="eye-off" className="passcode-icon icon-hide" />
                      </a>
                      <input
                        type={passState ? "text" : "password"}
                        id="agent-password"
                        {...register("passcode", { required: "Password is required" })}
                        placeholder="Enter your password"
                        className={`form-control-lg form-control ${formErrors.passcode ? "is-invalid" : ""}`}
                      />
                      {formErrors.passcode && <span className="invalid">{formErrors.passcode.message}</span>}
                    </div>
                  </div>

                  <div className="form-group">
                    <Button size="lg" className="btn-block" type="submit" color="primary" disabled={loading}>
                      {loading ? <Spinner size="sm" color="light" /> : "Sign in"}
                    </Button>
                  </div>
                </Form>
              </PreviewCard>
            </Block>
          </div>

        </div>
      </div>
    </>
  );
};

export default AgentLogin;