/**
 * Shared curated free-courseware catalog used by the self-healing
 * link replacement engine and the scheduled link-health audit script.
 */
export const REPLACEMENT_POOL = [
  // ── Data & Python (Index 0 preserved for deterministic TC2 compliance) ──
  {
    title: 'freeCodeCamp Data Analysis with Python',
    url: 'https://www.freecodecamp.org/learn/data-analysis-with-python/',
    platform: 'freeCodeCamp',
    topic_tags: ['data', 'python', 'analysis', 'bootcamp', 'career'],
  },
  {
    title: 'Khan Academy Statistics & Probability',
    url: 'https://www.khanacademy.org/math/statistics-probability',
    platform: 'Khan Academy',
    topic_tags: ['statistics', 'math', 'probability', 'data', 'quantitative'],
  },
  {
    title: 'Kaggle Pandas Course',
    url: 'https://www.kaggle.com/learn/pandas',
    platform: 'Kaggle',
    topic_tags: ['pandas', 'dataframes', 'data', 'cleaning', 'python'],
  },
  {
    title: 'Kaggle Data Visualization',
    url: 'https://www.kaggle.com/learn/data-visualization',
    platform: 'Kaggle',
    topic_tags: ['visualization', 'seaborn', 'matplotlib', 'charts', 'data'],
  },
  {
    title: 'Kaggle Intro to SQL & BigQuery',
    url: 'https://www.kaggle.com/learn/intro-to-sql',
    platform: 'Kaggle',
    topic_tags: ['sql', 'database', 'bigquery', 'queries', 'data'],
  },
  {
    title: 'Mode Analytics Interactive SQL Tutorial',
    url: 'https://mode.com/sql-tutorial/',
    platform: 'Mode Analytics',
    topic_tags: ['sql', 'joins', 'aggregations', 'database', 'analytics'],
  },
  {
    title: 'Microsoft Power BI Learning Path',
    url: 'https://learn.microsoft.com/en-us/power-bi/',
    platform: 'Microsoft Learn',
    topic_tags: ['powerbi', 'dax', 'bi', 'dashboards', 'analytics'],
  },
  {
    title: 'Python Official Tutorial & Language Reference',
    url: 'https://docs.python.org/3/tutorial/',
    platform: 'Python Docs',
    topic_tags: ['python', 'programming', 'syntax', 'functions', 'oop'],
  },
  {
    title: 'freeCodeCamp Scientific Computing with Python',
    url: 'https://www.freecodecamp.org/learn/scientific-computing-with-python/',
    platform: 'freeCodeCamp',
    topic_tags: ['python', 'algorithms', 'scientific', 'backend'],
  },

  // ── Full-Stack Web Development ──
  {
    title: 'MDN Web Docs – Learn Web Development',
    url: 'https://developer.mozilla.org/en-US/docs/Learn',
    platform: 'MDN',
    topic_tags: ['web', 'html', 'css', 'javascript', 'frontend', 'dom'],
  },
  {
    title: 'freeCodeCamp Responsive Web Design',
    url: 'https://www.freecodecamp.org/learn/2022/responsive-web-design/',
    platform: 'freeCodeCamp',
    topic_tags: ['web', 'html', 'css', 'design', 'flexbox', 'grid', 'responsive'],
  },
  {
    title: 'freeCodeCamp JavaScript Algorithms & Data Structures',
    url: 'https://www.freecodecamp.org/learn/javascript-algorithms-and-data-structures-v8/',
    platform: 'freeCodeCamp',
    topic_tags: ['javascript', 'js', 'algorithms', 'frontend', 'es6', 'functions'],
  },
  {
    title: 'React Official Documentation & Interactive Quick Start',
    url: 'https://react.dev/learn',
    platform: 'React Docs',
    topic_tags: ['react', 'components', 'hooks', 'ui', 'frontend', 'state'],
  },
  {
    title: 'The Odin Project Full Stack JavaScript',
    url: 'https://www.theodinproject.com/',
    platform: 'The Odin Project',
    topic_tags: ['web', 'fullstack', 'javascript', 'nodejs', 'express'],
  },
  {
    title: 'Full Stack Open – Modern Web Development (Univ. of Helsinki)',
    url: 'https://fullstackopen.com/en/',
    platform: 'Full Stack Open',
    topic_tags: ['fullstack', 'react', 'nodejs', 'graphql', 'typescript', 'backend'],
  },

  // ── Machine Learning & Artificial Intelligence ──
  {
    title: 'Google Machine Learning Crash Course',
    url: 'https://developers.google.com/machine-learning/crash-course',
    platform: 'Google',
    topic_tags: ['machine learning', 'ml', 'ai', 'tensorflow', 'regression', 'neural'],
  },
  {
    title: 'Fast.ai Practical Deep Learning for Coders',
    url: 'https://course.fast.ai/',
    platform: 'Fast.ai',
    topic_tags: ['deep learning', 'pytorch', 'ai', 'neural networks', 'computer vision'],
  },
  {
    title: 'Kaggle Intro to Machine Learning',
    url: 'https://www.kaggle.com/learn/intro-to-machine-learning',
    platform: 'Kaggle',
    topic_tags: ['machine learning', 'ml', 'scikit-learn', 'models', 'trees'],
  },
  {
    title: 'Hugging Face NLP & Transformers Course',
    url: 'https://huggingface.co/learn/nlp-course/chapter1/1',
    platform: 'Hugging Face',
    topic_tags: ['nlp', 'transformers', 'llm', 'ai', 'language models'],
  },
  {
    title: 'Scikit-Learn Machine Learning User Guide',
    url: 'https://scikit-learn.org/stable/user_guide.html',
    platform: 'Scikit-Learn',
    topic_tags: ['scikit-learn', 'clustering', 'classification', 'ml', 'models'],
  },

  // ── Cybersecurity & Systems Defense ──
  {
    title: 'Linux Journey – Linux Fundamentals & Administration',
    url: 'https://linuxjourney.com/',
    platform: 'Linux Journey',
    topic_tags: ['linux', 'sysadmin', 'cybersecurity', 'cli', 'permissions', 'bash'],
  },
  {
    title: 'PortSwigger Web Security Academy',
    url: 'https://portswigger.net/web-security',
    platform: 'PortSwigger',
    topic_tags: ['cybersecurity', 'security', 'web security', 'penetration', 'ethical hacking', 'xss', 'sql injection'],
  },
  {
    title: 'OverTheWire Bandit Wargame',
    url: 'https://overthewire.org/wargames/bandit/',
    platform: 'OverTheWire',
    topic_tags: ['cybersecurity', 'linux', 'wargames', 'security', 'terminal', 'ssh'],
  },
  {
    title: 'OWASP Top 10 Web Application Security',
    url: 'https://owasp.org/www-project-top-ten/',
    platform: 'OWASP',
    topic_tags: ['owasp', 'vulnerabilities', 'security', 'cybersecurity', 'appsec'],
  },

  // ── Cloud, DevOps & Containers ──
  {
    title: 'Microsoft Learn Azure Fundamentals (AZ-900)',
    url: 'https://learn.microsoft.com/en-us/training/paths/microsoft-azure-fundamentals-describe-cloud-concepts/',
    platform: 'Microsoft Learn',
    topic_tags: ['cloud', 'azure', 'devops', 'iaas', 'paas', 'networking'],
  },
  {
    title: 'Docker Official Getting Started Guide',
    url: 'https://docs.docker.com/get-started/',
    platform: 'Docker Docs',
    topic_tags: ['docker', 'containers', 'devops', 'dockerfile', 'microservices'],
  },
  {
    title: 'Kubernetes Interactive Tutorials & Architecture',
    url: 'https://kubernetes.io/docs/tutorials/kubernetes-basics/',
    platform: 'Kubernetes Docs',
    topic_tags: ['kubernetes', 'k8s', 'containers', 'pods', 'devops', 'orchestration'],
  },

  // ── Backend & Database Engineering ──
  {
    title: 'PostgreSQL Official Tutorial & Documentation',
    url: 'https://www.postgresql.org/docs/current/tutorial.html',
    platform: 'PostgreSQL Docs',
    topic_tags: ['postgresql', 'database', 'sql', 'indexes', 'relational', 'backend'],
  },
  {
    title: 'FastAPI Official Tutorial & Interactive Docs',
    url: 'https://fastapi.tiangolo.com/tutorial/',
    platform: 'FastAPI',
    topic_tags: ['fastapi', 'python', 'api', 'backend', 'rest', 'endpoints'],
  },

  // ── Mobile Development ──
  {
    title: 'Flutter Official Codelabs & Getting Started',
    url: 'https://docs.flutter.dev/get-started/codelab',
    platform: 'Flutter Docs',
    topic_tags: ['flutter', 'mobile', 'dart', 'cross-platform', 'app', 'ui'],
  },
  {
    title: 'Android Developers: Android Basics with Compose',
    url: 'https://developer.android.com/courses/android-basics-compose/course',
    platform: 'Android Developers',
    topic_tags: ['android', 'mobile', 'kotlin', 'compose', 'app'],
  },

  // ── UI/UX & Design ──
  {
    title: 'Laws of UX – Interactive Design Principles',
    url: 'https://lawsofux.com/',
    platform: 'Laws of UX',
    topic_tags: ['ux', 'ui', 'design', 'heuristics', 'product design', 'usability'],
  },
  {
    title: 'Google UX Design Professional Certificate (Free Audit)',
    url: 'https://www.coursera.org/professional-certificates/google-ux-design',
    platform: 'Coursera',
    topic_tags: ['ux', 'ui', 'design', 'figma', 'wireframing', 'user research'],
  },

  // ── Systems & Computer Science Core ──
  {
    title: 'The Rust Programming Language (The Book)',
    url: 'https://doc.rust-lang.org/book/',
    platform: 'Rust Docs',
    topic_tags: ['rust', 'systems', 'memory', 'concurrency', 'low level'],
  },
  {
    title: 'A Tour of Go (Official Interactive Tour)',
    url: 'https://go.dev/tour/welcome/1',
    platform: 'Go Dev',
    topic_tags: ['golang', 'go', 'concurrency', 'goroutines', 'systems', 'backend'],
  },
  {
    title: 'Harvard CS50x: Introduction to Computer Science',
    url: 'https://cs50.harvard.edu/x/',
    platform: 'Harvard University',
    topic_tags: ['computer science', 'cs50', 'c', 'algorithms', 'data structures'],
  },
];
