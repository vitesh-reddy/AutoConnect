/** Name, linked to the LinkedIn profile, and headline. `children` follow the name. */
export function Who({ person: { name, profileUrl, headline }, children }) {
  return (
    <div className="who">
      <span className="named" title={name}>
        <a href={profileUrl} target="_blank" rel="noopener noreferrer">
          {name}
        </a>
        {children}
      </span>
      <span className="under" title={headline}>
        {headline}
      </span>
    </div>
  );
}

export function Place({ person: { company, location } }) {
  return (
    <div className="place">
      {[company, location].filter(Boolean).map((text) => (
        <span key={text} title={text}>
          {text}
        </span>
      ))}
    </div>
  );
}
