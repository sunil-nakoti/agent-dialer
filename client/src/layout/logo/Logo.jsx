import React from "react";
import { Link } from "react-router-dom";

const Logo = () => {
  return (
    <Link to="/dashboard" className="logo-link" style={{ textDecoration: 'none', display: 'flex', alignItems: 'center', gap: 8 }}>
      <div style={{ display:'flex', alignItems:'center', justifyContent:'center', width:30, height:30, background:'linear-gradient(135deg,#6c63ff,#00d4aa)', borderRadius:7, flexShrink:0 }}>
        <span style={{ fontSize:16, lineHeight:1 }}>⚡</span>
      </div>
      <span style={{
        margin: 0,
        fontFamily: "'Inter', sans-serif",
        fontWeight: 800,
        fontSize: "20px",
        background: "linear-gradient(90deg, #6c63ff, #00d4aa)",
        WebkitBackgroundClip: "text",
        WebkitTextFillColor: "transparent",
        letterSpacing: "0.5px",
      }}>
        {/* [Hydrogen 4] Original: CloudDialer */}
        NovaDial
      </span>
    </Link>
  );
};

export default Logo;
