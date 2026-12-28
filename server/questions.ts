// The question types a host can ask, in the order they are offered; answers are in the order they are shown
export const QUESTIONS = [
  {
    id: 'f4206876-64bc-41b4-a54a-114239c88b91', description: 'Yes/No', answers: [
      ['3713bc74-b590-4550-8950-531fb807b0d7', 'Yes'],
      ['d74a5325-361f-4edb-bacd-a298bb405ea8', 'No'],
    ],
  },
  {
    id: '6c79921a-f096-4036-9250-12fec4931e53', description: 'Yes/No/Maybe', answers: [
      ['0906f110-0138-4cd8-adf2-d295e1b7bb4e', 'Yes'],
      ['ee8b2fd3-a36b-42c3-ae4a-1413de9da934', 'No'],
      ['7cbf3a52-7769-4211-939a-71fd1367714d', 'Maybe'],
    ],
  },
  {
    id: '662657f2-6b85-4ec2-8065-0ab33f0cfc24', description: 'Star Rating', answers: [
      ['b5464e82-f55a-498c-bf6b-325f227a3928', '0'],
      ['fcfb39af-a07b-4f1f-b0e3-6028a1912a77', '1'],
      ['7a04ec00-9b9e-494b-8c8a-58a4ceb1de75', '2'],
      ['427796b5-7c3a-4e58-88d4-4f209b0a372e', '3'],
      ['8c9cd1f6-a0ad-4dee-b02d-8dad0f9380f6', '4'],
      ['890308ef-4905-4751-b65b-c2a5601482ea', '5'],
    ],
  },
  {
    id: 'b6f8c53a-3643-43b9-9c11-a9143cdfd4ef', description: 'Fibonacci', answers: [
      ['bb06a9f4-6306-4bf7-8c50-f063607d7f38', '0'],
      ['00163717-4de0-4043-9514-7dd02bbf372a', '1'],
      ['ed2a18cd-d198-4471-a70b-7f540b6f93b2', '2'],
      ['f71a146f-8d2f-4787-877d-45c1bd4f5731', '3'],
      ['e918a9f8-07db-474b-972a-fb489302e412', '5'],
      ['d42ed2f8-fc22-429a-addc-aafc9efa07e3', '8'],
      ['e117e2e0-8439-47a9-9807-89da4ed83ab4', '13'],
      ['340268fe-c978-4598-8d95-47678daf7ad6', '100'],
      ['32560c84-cd40-47e8-8c99-af02db1714c2', 'coffee break'],
    ],
  },
] as const;
