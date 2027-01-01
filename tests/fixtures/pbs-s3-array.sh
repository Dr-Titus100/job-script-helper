#!/bin/bash
#PBS -N batch
#PBS -q workq
#PBS -l select=1:ncpus=1:mpiprocs=1:mem=8gb
#PBS -l walltime=01:00:00
#PBS -J 1-4
#PBS -j oe

cd "$PBS_O_WORKDIR"
echo "Job $PBS_JOBID started on $(hostname) at $(date)"
echo "Array task $PBS_ARRAY_INDEX"

export RESULTS_DIR="results/task-$PBS_ARRAY_INDEX"
mkdir -p "$RESULTS_DIR"

python run.py $PBS_ARRAY_INDEX "$RESULTS_DIR"

status=$?
aws s3 sync "$RESULTS_DIR/" "s3://my-lab-data/runs/job-$PBS_ARRAY_ID/task-$PBS_ARRAY_INDEX/" || status=$?
exit $status
