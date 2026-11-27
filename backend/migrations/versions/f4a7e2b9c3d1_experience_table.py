"""experience table

Revision ID: f4a7e2b9c3d1
Revises: 3be2e01c5761
Create Date: 2026-11-24 10:30:00.000000

复盘经验表：确认保存后持久化，复杂嵌套（facts/cause_hypotheses/trial/
observations/source_refs）以 JSON 保存 A4 逐项结构。
"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


# revision identifiers, used by Alembic.
revision: str = 'f4a7e2b9c3d1'
down_revision: Union[str, Sequence[str], None] = '3be2e01c5761'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    """Upgrade schema."""
    op.create_table(
        'experiences',
        sa.Column('id', sa.String(length=36), nullable=False),
        sa.Column('goal_id', sa.String(length=36), nullable=True),
        sa.Column('task_id', sa.String(length=36), nullable=True),
        sa.Column('feedback_id', sa.String(length=36), nullable=True),
        sa.Column('title', sa.String(length=120), nullable=False),
        sa.Column('situation', sa.Text(), nullable=False),
        sa.Column('applicability', sa.Text(), nullable=False),
        sa.Column('lesson', sa.Text(), nullable=False),
        sa.Column('limitations', sa.Text(), nullable=False),
        sa.Column('lifecycle_status', sa.String(length=16), nullable=False),
        sa.Column('evidence_status', sa.String(length=32), nullable=False),
        sa.Column('outcome', sa.String(length=16), nullable=False),
        sa.Column('hypothesis_status', sa.String(length=16), nullable=False),
        sa.Column('enabled', sa.Boolean(), nullable=False),
        sa.Column('reference_count', sa.Integer(), nullable=False),
        sa.Column('facts', sa.JSON(), nullable=False),
        sa.Column('cause_hypotheses', sa.JSON(), nullable=False),
        sa.Column('trial', sa.JSON(), nullable=True),
        sa.Column('observations', sa.JSON(), nullable=False),
        sa.Column('source_refs', sa.JSON(), nullable=False),
        sa.Column('observed_at', sa.DateTime(timezone=True), nullable=True),
        sa.Column('created_at', sa.DateTime(timezone=True), nullable=False),
        sa.Column('updated_at', sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(['goal_id'], ['goals.id'], ondelete='SET NULL'),
        sa.ForeignKeyConstraint(['task_id'], ['tasks.id'], ondelete='SET NULL'),
        sa.ForeignKeyConstraint(
            ['feedback_id'], ['feedback_records.id'], ondelete='SET NULL'
        ),
        sa.PrimaryKeyConstraint('id'),
    )
    with op.batch_alter_table('experiences', schema=None) as batch_op:
        batch_op.create_index(batch_op.f('ix_experiences_goal_id'), ['goal_id'], unique=False)
        batch_op.create_index(batch_op.f('ix_experiences_task_id'), ['task_id'], unique=False)


def downgrade() -> None:
    """Downgrade schema."""
    with op.batch_alter_table('experiences', schema=None) as batch_op:
        batch_op.drop_index(batch_op.f('ix_experiences_task_id'))
        batch_op.drop_index(batch_op.f('ix_experiences_goal_id'))

    op.drop_table('experiences')
